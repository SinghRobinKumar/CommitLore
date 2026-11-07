import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension('robin-local.commit-lore');
  assert.ok(extension, 'Extension manifest discovered');
  await extension.activate();
  assert.equal(extension.isActive, true);
  const commands = await vscode.commands.getCommands(true);
  for (const command of ['generate', 'generateWithIntent', 'setApiKey', 'clearApiKey', 'cancel']) assert.ok(commands.includes(`commitLore.${command}`), `Command registered: ${command}`);
  assert.equal(vscode.workspace.getConfiguration('commitLore').get('model'), 'gemini-3.5-flash-lite');
  assert.equal(vscode.workspace.getConfiguration('commitLore').get('maxDiffChars'), 60000);
  assert.equal(vscode.workspace.getConfiguration('commitLore').get('includeProjectContext'), true);
  assert.equal(vscode.workspace.getConfiguration('commitLore').get('diffContextLines'), 8);
  assert.equal(vscode.workspace.getConfiguration('commitLore').get('maxOutputTokens'), 4096);
  const git = vscode.extensions.getExtension('vscode.git');
  assert.ok(git);
  const gitExports = await git.activate();
  const api = gitExports.getAPI(1);
  for (let attempt = 0; attempt < 40 && !api.repositories.length; attempt++) await new Promise(resolve => setTimeout(resolve, 250));
  assert.ok(api.repositories.length, 'Built-in Git detects the test repository');
  const repository = api.repositories[0];
  const previous = repository.inputBox.value;
  repository.inputBox.value = 'CommitLore host smoke test';
  assert.equal(repository.inputBox.value, 'CommitLore host smoke test');
  repository.inputBox.value = previous;
  await vscode.commands.executeCommand('commitLore.cancel');
  await vscode.commands.executeCommand('commitLore.clearApiKey');
  const manifest = extension.packageJSON;
  assert.ok(manifest.contributes.menus['scm/title'].some((item: { command: string }) => item.command === 'commitLore.generate'));
  const result = { passed: true, vscodeVersion: vscode.version, extensionVersion: extension.packageJSON.version, commandsRegistered: 5, gitRepositoryDetected: true, inputBoxWritable: true, model: 'gemini-3.5-flash-lite', liveGeminiRequest: false };
  await fs.writeFile(path.join(extension.extensionPath, 'work/host-test-result.json'), JSON.stringify(result, null, 2));
  console.log('CommitLore extension host smoke checks passed:', JSON.stringify(result));
}
