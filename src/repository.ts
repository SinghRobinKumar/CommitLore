import * as path from 'node:path';
import * as vscode from 'vscode';
import type { GitAPI, GitExtension, Repository } from './types';

export function pathContains(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function sameUri(left: vscode.Uri, right: vscode.Uri): boolean {
  return left.scheme === right.scheme && left.authority === right.authority
    && path.relative(left.fsPath, right.fsPath) === '';
}

export async function getGitAPI(): Promise<GitAPI> {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  if (!extension) throw new Error('The built-in VS Code Git extension is unavailable. Enable Git in Extensions and reload VS Code.');
  const exports = extension.isActive ? extension.exports : await extension.activate();
  if (!exports.enabled) throw new Error('VS Code Git is disabled. Enable git.enabled in Settings.');
  const api = exports.getAPI(1);
  if (api.state !== 'initialized') {
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { subscription.dispose(); resolve(); }, 10_000);
      const subscription = api.onDidChangeState(state => {
        if (state === 'initialized') { clearTimeout(timer); subscription.dispose(); resolve(); }
      });
    });
  }
  return api;
}

export async function chooseRepository(api: GitAPI, argument: unknown): Promise<Repository | undefined> {
  if (!api.repositories.length) throw new Error('No Git repositories found. Open a Git project in VS Code, then try again.');
  const root = argument && typeof argument === 'object' && 'rootUri' in argument ? argument.rootUri : undefined;
  if (root instanceof vscode.Uri) {
    const matched = api.repositories.find(repository => sameUri(repository.rootUri, root));
    if (!matched) throw new Error('The selected Git repository is no longer open. Refresh Source Control and try again.');
    return matched;
  }
  if (api.repositories.length === 1) return api.repositories[0];
  const activeFile = vscode.window.activeTextEditor?.document.uri;
  if (activeFile?.scheme === 'file') {
    const containing = api.repositories.filter(repo => pathContains(repo.rootUri.fsPath, activeFile.fsPath))
      .sort((a, b) => b.rootUri.fsPath.length - a.rootUri.fsPath.length);
    if (containing[0]) return containing[0];
  }
  const picked = await vscode.window.showQuickPick(api.repositories.map(repository => ({
    label: path.basename(repository.rootUri.fsPath), description: repository.rootUri.fsPath, repository,
  })), { title: 'CommitLore: Choose repository', placeHolder: 'Generate a message for which Git repository?' });
  return picked?.repository;
}
