import * as vscode from 'vscode';
import { collectContext, checkAborted } from './git';
import { generateMessage } from './gemini';
import { systemPrompt, userPrompt } from './prompt';
import { chooseRepository, getGitAPI } from './repository';
import type { Settings } from './types';

const API_KEY_SECRET = 'commitLore.apiKey';
const inFlight = new Set<string>();
const controllers = new Set<AbortController>();

export function readSettings(root: vscode.Uri): Settings {
  const config = vscode.workspace.getConfiguration('commitLore', root);
  const finite = (key: string, fallback: number, min: number, max: number): number => {
    const value = config.get<unknown>(key, fallback);
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  return {
    model: config.get<string>('model', 'gemini-3.5-flash-lite'),
    temperature: finite('temperature', 0.3, 0, 2),
    maxOutputTokens: Math.floor(finite('maxOutputTokens', 4096, 128, 65536)),
    maxDiffChars: Math.floor(finite('maxDiffChars', 60000, 1000, 1000000)),
    language: config.get<string>('language', 'English'),
    useConventionalCommits: config.get<boolean>('useConventionalCommits', true),
    matchRecentCommitStyle: config.get<boolean>('matchRecentCommitStyle', true),
    systemPromptOverride: config.get<string>('systemPromptOverride', ''),
    extraInstructions: config.get<string>('extraInstructions', ''),
    diffContextLines: Math.floor(finite('diffContextLines', 8, 0, 30)),
    includeProjectContext: config.get<boolean>('includeProjectContext', true),
    maxContextChars: Math.floor(finite('maxContextChars', 16000, 0, 60000)),
  };
}

async function setApiKey(context: vscode.ExtensionContext): Promise<string | undefined> {
  const key = await vscode.window.showInputBox({
    title: 'CommitLore: Set Gemini API Key', password: true, ignoreFocusOut: true,
    prompt: 'Enter your Google AI Studio API key. Stored securely in VS Code SecretStorage.',
    placeHolder: 'Gemini API key',
    validateInput: value => value.trim() ? undefined : 'Enter a Gemini API key.',
  });
  if (!key?.trim()) return undefined;
  await context.secrets.store(API_KEY_SECRET, key.trim());
  return key.trim();
}

async function generate(context: vscode.ExtensionContext, argument: unknown, withIntent = false): Promise<void> {
  if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before generating commit messages.');
  const api = await getGitAPI();
  const repository = await chooseRepository(api, argument);
  if (!repository) return;
  if (repository.rootUri.scheme !== 'file') throw new Error('CommitLore requires a repository on the extension host filesystem.');
  const identity = repository.rootUri.toString();
  if (inFlight.has(identity)) { void vscode.window.showInformationMessage('CommitLore is already generating a message for this repository.'); return; }
  inFlight.add(identity);
  try {
    const previous = repository.inputBox.value;
    if (previous.trim() && await vscode.window.showWarningMessage('Replace the existing commit message?', { modal: true }, 'Replace') !== 'Replace') return;
    const intent = withIntent ? await vscode.window.showInputBox({
      title: 'CommitLore: What was the goal of this change?',
      prompt: 'Optional: describe the problem or intended outcome. This is sent to Gemini alongside the diff.',
      placeHolder: 'Example: Stop duplicate submissions when checkout is clicked twice',
      ignoreFocusOut: true,
    }) : '';
    if (intent === undefined) return;
    const apiKey = await context.secrets.get(API_KEY_SECRET) ?? await setApiKey(context);
    if (!apiKey) return;
    const settings = readSettings(repository.rootUri);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.SourceControl, title: 'CommitLore', cancellable: true }, async (progress, token) => {
      const controller = new AbortController();
      controllers.add(controller);
      void vscode.commands.executeCommand('setContext', 'commitLore.generating', true);
      const cancellation = token.onCancellationRequested(() => controller.abort());
      if (token.isCancellationRequested) controller.abort();
      try {
        progress.report({ message: 'Reading changes and related context…' });
        const collected = await collectContext({
          gitPath: api.git.path, root: repository.rootUri.fsPath, budget: settings.maxDiffChars,
          includeRecent: settings.matchRecentCommitStyle, signal: controller.signal,
          contextLines: settings.diffContextLines, includeProjectContext: settings.includeProjectContext,
          maxContextChars: settings.maxContextChars,
          onWorkingTree: () => { void vscode.window.showInformationMessage('No staged changes found. CommitLore is using tracked working tree changes; stage new files to include them.'); },
        });
        collected.intent = intent.trim().slice(0, 4000);
        checkAborted(controller.signal);
        progress.report({ message: `Understanding behavior and writing with ${settings.model}…` });
        const message = await generateMessage(apiKey, settings, systemPrompt(settings), userPrompt(collected, settings), controller.signal);
        checkAborted(controller.signal);
        // Preserve anything typed while the network request was in flight.
        while (repository.inputBox.value !== previous) {
          const current = repository.inputBox.value;
          if (await vscode.window.showWarningMessage('The commit message changed during generation. Replace it with the generated message?', { modal: true }, 'Replace') !== 'Replace') return;
          checkAborted(controller.signal);
          if (repository.inputBox.value === current) break;
        }
        checkAborted(controller.signal);
        repository.inputBox.value = message;
        vscode.window.setStatusBarMessage('$(sparkle) CommitLore: message ready — review it in Source Control', 6000);
      } finally {
        cancellation.dispose();
        controllers.delete(controller);
        void vscode.commands.executeCommand('setContext', 'commitLore.generating', controllers.size > 0);
      }
    });
  } finally {
    inFlight.delete(identity);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const handle = (task: () => Promise<unknown>): Promise<unknown> => task().catch(error => {
    if (error instanceof Error && error.name === 'AbortError') {
      vscode.window.setStatusBarMessage('CommitLore: generation cancelled', 3000);
      return;
    }
    return vscode.window.showErrorMessage(`CommitLore: ${error instanceof Error ? error.message : 'An unexpected error occurred.'}`);
  });
  context.subscriptions.push(
    vscode.commands.registerCommand('commitLore.generate', (argument: unknown) => handle(() => generate(context, argument))),
    vscode.commands.registerCommand('commitLore.generateWithIntent', (argument: unknown) => handle(() => generate(context, argument, true))),
    vscode.commands.registerCommand('commitLore.setApiKey', () => handle(async () => {
      if (await setApiKey(context)) void vscode.window.showInformationMessage('CommitLore: Gemini API key saved securely.');
    })),
    vscode.commands.registerCommand('commitLore.clearApiKey', () => handle(async () => {
      await context.secrets.delete(API_KEY_SECRET);
      void vscode.window.showInformationMessage('CommitLore: Gemini API key removed.');
    })),
    vscode.commands.registerCommand('commitLore.cancel', () => {
      for (const controller of controllers) controller.abort();
    }),
  );
}

export function deactivate(): void {
  for (const controller of controllers) controller.abort();
  controllers.clear();
}
