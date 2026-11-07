import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { allocateFairShares, omissionReason, parseNameStatus, prepareDiff, trimPatch } from '../src/diff';
import { collectSupportingContext, localImportCandidates } from '../src/context';
import { collectContext } from '../src/git';
import { cleanMessage, extractMessage, generateMessage } from '../src/gemini';
import { systemPrompt, userPrompt } from '../src/prompt';
import type { Settings } from '../src/types';

const defaults: Settings = {
  model: 'gemini-3.5-flash-lite', temperature: 0.3, maxOutputTokens: 1500,
  maxDiffChars: 60000, language: 'English', useConventionalCommits: true,
  matchRecentCommitStyle: true, systemPromptOverride: '', extraInstructions: '',
  diffContextLines: 8, includeProjectContext: true, maxContextChars: 16000,
};
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const signal = () => new AbortController().signal;
const payload = (text = 'feat: Add example\n\n- Add a sample change') => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });

test('max-min shares redistribute unused capacity and handle tiny budgets', () => {
  assert.deepEqual(allocateFairShares([1000000, 100, 1000], 2100), [1000, 100, 1000]);
  assert.deepEqual(allocateFairShares([10, 10, 10], 2), [1, 1, 0]);
  assert.deepEqual(allocateFairShares([2, 4], 100), [2, 4]);
  assert.deepEqual(allocateFairShares([10, 20], 0), [0, 0]);
});

test('large first file cannot crowd out later files; omissions are explicit', () => {
  const result = prepareDiff([
    { path: 'huge.ts', text: 'A'.repeat(1000000) },
    { path: 'small.ts', text: 'B'.repeat(100) },
    { path: 'medium.ts', text: 'C'.repeat(1000) },
    { path: 'package-lock.json', text: 'DO NOT SEND', omittedReason: 'lockfile' },
  ], 2104);
  assert.equal(result.diff.length, 2104);
  assert.ok(result.diff.includes('B'.repeat(100)));
  assert.ok(result.diff.includes('C'.repeat(1000)));
  assert.ok(result.notes.some(note => note.includes('huge.ts') && note.includes('truncated')));
  assert.ok(result.notes.some(note => note.includes('package-lock.json') && note.includes('omitted')));
  assert.ok(!result.diff.includes('DO NOT SEND'));
});

test('diff budgeting invariants across different file counts and budgets', () => {
  for (const count of [0, 1, 2, 9, 100]) {
    for (const budget of [0, 1, 2, 15, 1000, 60000]) {
      const parts = Array.from({ length: count }, (_, i) => ({ path: `file-${i}`, text: `${i}\n`.repeat((i + 1) * 200) }));
      const result = prepareDiff(parts, budget);
      assert.ok(result.diff.length <= budget, `${count} files, budget ${budget}`);
    }
  }
});

test('NUL-separated statuses preserve tabs, Unicode and renamed paths', () => {
  assert.deepEqual(parseNameStatus('M\0src/a\tb.ts\0R100\0old name\0new name\0A\0新.ts\0'), [
    { status: 'M', path: 'src/a\tb.ts' }, { status: 'R100', oldPath: 'old name', path: 'new name' }, { status: 'A', path: '新.ts' },
  ]);
});

test('skip common lockfiles, minified bundles and source maps', () => {
  for (const name of ['package-lock.json', 'nested/yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'uv.lock', 'bun.lockb', 'script.min.js', 'style.min.css', 'app.js.map']) assert.ok(omissionReason(name));
  for (const name of ['src/lock.ts', 'main.ts', 'readme.md']) assert.equal(omissionReason(name), undefined);
});

test('clean response fences and surrounding quotes, preserving body', () => {
  assert.equal(cleanMessage('```text\n"feat: Add sample\n\n- Document behavior"\n```'), 'feat: Add sample\n\n- Document behavior');
});

test('reject blocked, empty and token-limited responses; filter thinking parts', () => {
  assert.throws(() => extractMessage({ promptFeedback: { blockReason: 'SAFETY' } }), /blocked/);
  assert.throws(() => extractMessage({ candidates: [{ finishReason: 'SAFETY' }] }), /blocked/);
  assert.throws(() => extractMessage({ candidates: [{ finishReason: 'MAX_TOKENS' }] }), /token limit/);
  assert.throws(() => extractMessage({ candidates: [] }), /empty/);
  assert.equal(extractMessage({ candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'private reasoning' }, { text: 'fix: Fix example' }] } }] }), 'fix: Fix example');
});

test('Gemini request uses key header and the configured prompts', async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    assert.ok(!String(url).includes('test-key'));
    assert.equal((init?.headers as Record<string, string>)['x-goog-api-key'], 'test-key');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.systemInstruction.parts[0].text, 'system');
    assert.equal(body.contents[0].parts[0].text, 'context');
    assert.deepEqual(body.generationConfig, { temperature: 0.3, maxOutputTokens: 1500 });
    return Response.json(payload());
  };
  assert.match(await generateMessage('test-key', defaults, 'system', 'context', signal()), /^feat:/);
});

for (const [status, expected] of [[400, /rejected the request/], [401, /authentication/], [403, /denied/], [404, /model not found/], [429, /rate limit or quota/], [500, /temporarily unavailable/], [503, /temporarily unavailable/]] as const) {
  test(`readable Gemini HTTP ${status} error without echoing response secrets`, async () => {
    globalThis.fetch = async () => Response.json({ error: { message: 'private-context' } }, { status });
    await assert.rejects(generateMessage('test-key', defaults, 'system', 'context', signal()), error => {
      assert.match(String(error), expected);
      assert.ok(!String(error).includes('private-context'));
      return true;
    });
  });
}

test('invalid API key, network loss and cancellation produce distinct outcomes', async () => {
  globalThis.fetch = async () => Response.json({ error: { message: 'API key not valid' } }, { status: 400 });
  await assert.rejects(generateMessage('test-key', defaults, '', '', signal()), /rejected the API key/);
  globalThis.fetch = async () => { throw new TypeError('network failed'); };
  await assert.rejects(generateMessage('test-key', defaults, '', '', signal()), /internet connection/);
  const controller = new AbortController();
  globalThis.fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    controller.abort();
  });
  await assert.rejects(generateMessage('test-key', defaults, '', '', controller.signal), { name: 'AbortError' });
});

test('model ID cannot change the fixed Google endpoint', async () => {
  await assert.rejects(generateMessage('test-key', { ...defaults, model: '../evil?key=x' }, '', '', signal()), /Invalid Gemini model/);
});

test('system prompt override fully replaces defaults and extra instructions', () => {
  assert.equal(systemPrompt({ ...defaults, systemPromptOverride: 'Only custom', extraInstructions: 'extra' }), 'Only custom');
  assert.ok(systemPrompt({ ...defaults, extraInstructions: 'Use short bullets' }).endsWith('Use short bullets'));
});

test('large diffs distribute the budget across early and late hunks', () => {
  const prefix = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n';
  const patch = prefix + '@@ -1,100 +1,100 @@ function early()\n' + ' unchanged\n'.repeat(80) + '-oldEarly()\n+newEarly()\n'
    + '@@ -500,100 +500,100 @@ function late()\n' + ' unchanged\n'.repeat(80) + '-oldLate()\n+newLate()\n';
  const sampled = trimPatch(patch, 400);
  assert.ok(sampled.length <= 400);
  assert.match(sampled, /newEarly/);
  assert.match(sampled, /newLate/);
  assert.match(sampled, /function late/);
});

test('related imports stay inside the repository and avoid sensitive files', () => {
  const candidates = localImportCandidates('src/view.ts', `import { helper } from './helper.js';\nconst x = require('../secrets/token');\nimport '../../../outside';\nimport './.env';`);
  assert.ok(candidates.includes('src/helper.ts'));
  assert.ok(!candidates.some(candidate => candidate.startsWith('../') || candidate.includes('secrets/') || candidate.includes('.env')));
});

test('supporting context is bounded, excludes arbitrary package fields and labels background evidence', async () => {
  const files = new Map([
    ['package.json', JSON.stringify({ name: 'checkout-app', description: 'Order checkout', dependencies: { zod: '^3' }, privateNotes: 'DO-NOT-INCLUDE' })],
    ['README.md', '# Checkout\n' + 'Project background\n'.repeat(1000)],
    ['src/checkout.ts', `import { validate } from './validation';\nexport const checkout = validate;`],
    ['src/validation.ts', 'export const validate = (value) => value.quantity > 0;\n'],
    ['src/checkout.test.ts', 'test("reject empty carts", () => {});\n'],
  ]);
  const result = await collectSupportingContext({
    files: [{ path: 'src/checkout.ts', status: 'M' }], tracked: new Set(files.keys()), budget: 4000, staged: true,
    checkCancelled() {}, readSnapshot: async file => ({ text: files.get(file) ?? '', truncated: false }),
  });
  assert.ok(result.length <= 4000);
  assert.match(result, /checkout-app/);
  assert.match(result, /Direct dependency/);
  assert.match(result, /Related test/);
  assert.match(result, /supporting file, not a change/);
  assert.ok(!result.includes('DO-NOT-INCLUDE'));
  const disabled = await collectSupportingContext({ files: [], tracked: new Set(), budget: 0, staged: true, checkCancelled() {}, readSnapshot: async () => { throw new Error('must not read'); } });
  assert.equal(disabled, '');
});

test('change prompt distinguishes intent, supporting context and evidence of actual changes', () => {
  const prompt = userPrompt({ staged: true, branch: 'main', recentCommits: '', files: [{ status: 'M', path: 'checkout.ts' }], stat: '1 file changed', diff: '+validate()', notes: [], intent: 'Prevent empty cart orders', supportingContext: 'Existing validation contract' }, defaults);
  assert.match(prompt, /Prevent empty cart orders/);
  assert.match(prompt, /background only, not additional changes/);
  assert.match(systemPrompt(defaults), /never claim tests passed/);
  assert.match(systemPrompt(defaults), /previous behavior and the resulting behavior/);
});

function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
}

let fixtureNumber = 0;
async function fixture(): Promise<string> {
  const root = path.resolve('work', `git-fixture-${Date.now()}-${fixtureNumber++}`);
  await fs.mkdir(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'CommitLore Test');
  git(root, 'config', 'user.email', 'test@example.invalid');
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'config', 'commit.gpgSign', 'false');
  return root;
}
const collect = (root: string, onWorkingTree = () => {}, budget = 60000) => collectContext({ gitPath: 'git', root, budget, includeRecent: true, signal: signal(), onWorkingTree });

test('real Git: unborn repository with staged files, binary and skipped lockfile', async () => {
  const root = await fixture();
  await fs.writeFile(path.join(root, 'new file.ts'), 'export const value = 1;\n');
  await fs.writeFile(path.join(root, 'package-lock.json'), 'LOCKFILE-CONTENT-MUST-NOT-BE-SENT\n');
  await fs.writeFile(path.join(root, 'picture.bin'), Buffer.from([0, 1, 2, 0, 5]));
  git(root, 'add', '.');
  const before = git(root, 'status', '--porcelain=v1');
  const context = await collect(root);
  assert.equal(context.staged, true);
  assert.equal(context.branch, 'main');
  assert.equal(context.recentCommits, '');
  assert.equal(context.files.length, 3);
  assert.match(context.diff, /export const value/);
  assert.ok(!context.diff.includes('LOCKFILE-CONTENT'));
  assert.ok(context.notes.some(note => note.includes('binary file')));
  assert.equal(git(root, 'status', '--porcelain=v1'), before);
  const prompt = userPrompt(context, defaults);
  assert.match(prompt, /Changed files/);
  assert.match(prompt, /Diff stat/);
  assert.match(prompt, /No commits yet/);
});

test('real Git: staged content wins over unstaged edits; no commit is created', async () => {
  const root = await fixture();
  await fs.writeFile(path.join(root, 'sample.ts'), 'initial\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'chore: Initial sample');
  const head = git(root, 'rev-parse', 'HEAD');
  await fs.writeFile(path.join(root, 'sample.ts'), 'STAGED CONTENT\n');
  git(root, 'add', '.');
  await fs.writeFile(path.join(root, 'sample.ts'), 'UNSTAGED CONTENT\n');
  const context = await collect(root);
  assert.match(context.diff, /STAGED CONTENT/);
  assert.ok(!context.diff.includes('UNSTAGED CONTENT'));
  assert.equal(context.recentCommits, 'chore: Initial sample');
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
});

test('real Git: nothing staged uses working tree and excludes untracked files', async () => {
  const root = await fixture();
  await fs.writeFile(path.join(root, 'sample.ts'), 'initial\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'Initial sample');
  await fs.writeFile(path.join(root, 'sample.ts'), 'WORKING TREE CONTENT\n');
  await fs.writeFile(path.join(root, 'untracked.ts'), 'UNTRACKED CONTENT\n');
  let notified = false;
  const context = await collect(root, () => { notified = true; });
  assert.equal(context.staged, false);
  assert.equal(notified, true);
  assert.match(context.diff, /WORKING TREE CONTENT/);
  assert.ok(!context.files.some(file => file.path === 'untracked.ts'));
});

test('real Git: huge patch preserves small file, full inventory and stat', async () => {
  const root = await fixture();
  await fs.writeFile(path.join(root, 'a-huge.ts'), 'export const veryLong = "' + 'x'.repeat(2_000_000) + '";\n');
  await fs.writeFile(path.join(root, 'z-small.ts'), 'export const small = true;\n');
  git(root, 'add', '.');
  const context = await collect(root, () => {}, 1000);
  assert.ok(context.diff.length <= 1000);
  assert.match(context.diff, /export const small/);
  assert.equal(context.files.length, 2);
  assert.match(context.stat, /2 files changed/);
  assert.ok(context.notes.some(note => note.includes('a-huge.ts') && note.includes('truncated')));
});

test('real Git: rename, detached HEAD and literal pathspec-shaped filenames', async () => {
  const root = await fixture();
  await fs.writeFile(path.join(root, '[glob].ts'), 'literal content\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'Initial sample');
  git(root, 'checkout', '--detach', '-q');
  git(root, 'mv', '[glob].ts', 'renamed.ts');
  const context = await collect(root);
  assert.match(context.branch, /detached HEAD/);
  assert.ok(context.files.some(file => file.status === 'R100' && file.oldPath === '[glob].ts'));
  assert.match(context.diff, /rename to renamed.ts/);
});

test('real Git: clean repo has an actionable message; cancelled read exits immediately', async () => {
  const root = await fixture();
  await assert.rejects(collect(root), /No tracked changes/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(collectContext({ gitPath: 'git', root, budget: 1000, includeRecent: true, signal: controller.signal, onWorkingTree() {} }), { name: 'AbortError' });
});

test('real Git: supporting context uses the index and never includes unstaged dependency edits', async () => {
  const root = await fixture();
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'indexed-project', description: 'Staged package description' }));
  await fs.writeFile(path.join(root, 'src', 'helper.ts'), 'export const helper = "INDEXED-CONTRACT";\n');
  await fs.writeFile(path.join(root, 'src', 'action.ts'), `import { helper } from './helper';\nexport const action = helper;\n`);
  await fs.writeFile(path.join(root, 'src', 'action.test.ts'), 'test("INDEXED-TEST", () => {});\n');
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'Initial project');
  await fs.writeFile(path.join(root, 'src', 'action.ts'), `import { helper } from './helper';\nexport const action = () => helper;\n`);
  git(root, 'add', 'src/action.ts');
  await fs.writeFile(path.join(root, 'src', 'helper.ts'), 'export const helper = "UNSTAGED-MUST-NOT-APPEAR";\n');
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'UNSTAGED-PACKAGE' }));
  const context = await collectContext({ gitPath: 'git', root, budget: 60000, includeRecent: true, signal: signal(), onWorkingTree() {}, includeProjectContext: true, maxContextChars: 16000 });
  assert.match(context.supportingContext ?? '', /INDEXED-CONTRACT/);
  assert.match(context.supportingContext ?? '', /INDEXED-TEST/);
  assert.match(context.supportingContext ?? '', /indexed-project/);
  assert.ok(!context.supportingContext?.includes('UNSTAGED'));
  assert.equal(context.files.length, 1);
});

test('real Git: working-tree context reads tracked working-tree content, with an off switch', async () => {
  const root = await fixture();
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'working-project' }));
  await fs.writeFile(path.join(root, 'helper.ts'), 'export const helper = "original";\n');
  await fs.writeFile(path.join(root, 'action.ts'), `import { helper } from './helper';\nexport const action = helper;\n`);
  git(root, 'add', '.'); git(root, 'commit', '-qm', 'Initial project');
  await fs.writeFile(path.join(root, 'action.ts'), `import { helper } from './helper';\nexport const action = () => helper;\n`);
  const options = { gitPath: 'git', root, budget: 60000, includeRecent: false, signal: signal(), onWorkingTree() {}, maxContextChars: 16000 };
  const context = await collectContext({ ...options, includeProjectContext: true });
  assert.equal(context.staged, false);
  assert.match(context.supportingContext ?? '', /tracked working tree snapshot/);
  assert.match(context.supportingContext ?? '', /working-project/);
  assert.equal((await collectContext({ ...options, includeProjectContext: false })).supportingContext, '');
});

// A VS Code facade exercises command behavior without touching the user's profile.
class MockUri {
  scheme = 'file'; authority = '';
  constructor(readonly fsPath: string) {}
  toString() { return pathToFileURL(this.fsPath).toString(); }
}
const handlers = new Map<string, (...args: unknown[]) => unknown>();
const secrets = new Map<string, string>();
const errors: string[] = [];
const warnings: string[] = [];
let warningAnswer: string | undefined = 'Replace';
let apiRepos: { rootUri: MockUri; inputBox: { value: string } }[] = [];
let pickedIndex = 0;
let activeUri: MockUri | undefined;
let inputValue: string | undefined = 'mock-api-key';
const facade = {
  Uri: MockUri,
  ProgressLocation: { SourceControl: 1 },
  workspace: { isTrusted: true, getConfiguration: () => ({ get: (key: keyof Settings, fallback: unknown) => defaults[key] ?? fallback }) },
  extensions: { getExtension: () => ({ isActive: true, exports: { enabled: true, getAPI: () => ({ git: { path: 'git' }, state: 'initialized', repositories: apiRepos }) } }) },
  commands: {
    registerCommand: (name: string, callback: (...args: unknown[]) => unknown) => { handlers.set(name, callback); return { dispose() { handlers.delete(name); } }; },
    executeCommand: async () => {},
  },
  window: {
    get activeTextEditor() { return activeUri ? { document: { uri: activeUri } } : undefined; },
    showInputBox: async (options: { password?: boolean }) => { if (options.password !== undefined) assert.equal(options.password, true); return inputValue; },
    showInformationMessage: async () => undefined,
    showWarningMessage: async (message: string) => { warnings.push(message); return warningAnswer; },
    showErrorMessage: async (message: string) => { errors.push(message); },
    showQuickPick: async (items: unknown[]) => items[pickedIndex],
    setStatusBarMessage: () => ({ dispose() {} }),
    withProgress: async (_options: unknown, task: Function) => task({ report() {} }, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) }),
  },
};
(globalThis as typeof globalThis & { __commitLoreVscode: unknown }).__commitLoreVscode = facade;

test('multi-repo selection: SCM root, nested editor, picker, stale repo and no repos', async () => {
  const { chooseRepository } = await import('../src/repository');
  const first = { rootUri: new MockUri(path.resolve('work', 'one')), inputBox: { value: '' } };
  const nested = { rootUri: new MockUri(path.resolve('work', 'one', 'nested')), inputBox: { value: '' } };
  const api = { repositories: [first, nested] };
  assert.equal(await chooseRepository(api as never, { rootUri: first.rootUri }), first);
  activeUri = new MockUri(path.join(nested.rootUri.fsPath, 'a.ts'));
  assert.equal(await chooseRepository(api as never, undefined), nested);
  activeUri = undefined; pickedIndex = 1;
  assert.equal(await chooseRepository(api as never, undefined), nested);
  await assert.rejects(chooseRepository({ repositories: [] } as never, undefined), /No Git repositories/);
  await assert.rejects(chooseRepository(api as never, { rootUri: new MockUri(path.resolve('work', 'missing')) }), /no longer open/);
});

test('command flow: secure key prompt, fill box, protect existing text and edited drafts, cancel request', async () => {
  const { activate, deactivate } = await import('../src/extension');
  const root = await fixture();
  await fs.writeFile(path.join(root, 'example.ts'), 'export const example = true;\n');
  git(root, 'add', '.');
  const repository = { rootUri: new MockUri(root), inputBox: { value: '' } };
  apiRepos = [repository];
  const context = { subscriptions: [], secrets: {
    get: async (key: string) => secrets.get(key),
    store: async (key: string, value: string) => { secrets.set(key, value); },
    delete: async (key: string) => { secrets.delete(key); },
  } };
  activate(context as never);
  globalThis.fetch = async () => Response.json(payload());
  await handlers.get('commitLore.generate')?.({ rootUri: repository.rootUri });
  assert.match(repository.inputBox.value, /^feat:/);
  assert.equal(secrets.get('commitLore.apiKey'), 'mock-api-key');
  assert.deepEqual(errors, []);
  repository.inputBox.value = '';
  inputValue = 'Prevent duplicate submissions';
  let intentRequests = 0;
  globalThis.fetch = async (_url, init) => {
    intentRequests++;
    assert.match(String(init?.body), /Prevent duplicate submissions/);
    return Response.json(payload());
  };
  await handlers.get('commitLore.generateWithIntent')?.();
  assert.match(repository.inputBox.value, /^feat:/);
  assert.equal(intentRequests, 1);
  warningAnswer = undefined;
  repository.inputBox.value = 'Keep my existing draft';
  await handlers.get('commitLore.generate')?.();
  assert.equal(repository.inputBox.value, 'Keep my existing draft');
  repository.inputBox.value = '';
  globalThis.fetch = async () => { repository.inputBox.value = 'Draft typed during request'; return Response.json(payload()); };
  await handlers.get('commitLore.generate')?.();
  assert.equal(repository.inputBox.value, 'Draft typed during request');
  assert.ok(warnings.some(warning => warning.includes('changed during generation')));
  warningAnswer = 'Replace'; repository.inputBox.value = '';
  globalThis.fetch = async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    void handlers.get('commitLore.cancel')?.();
  });
  await handlers.get('commitLore.generate')?.();
  assert.equal(repository.inputBox.value, '');
  assert.deepEqual(errors, []);
  await handlers.get('commitLore.clearApiKey')?.();
  assert.equal(secrets.size, 0);
  inputValue = undefined;
  await handlers.get('commitLore.generate')?.();
  assert.equal(repository.inputBox.value, '');
  assert.equal(secrets.size, 0);
  deactivate();
  for (const disposable of context.subscriptions as { dispose(): void }[]) disposable.dispose();
});
