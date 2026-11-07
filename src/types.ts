import type * as vscode from 'vscode';

// The read/write surface used from the built-in Git extension's public API v1.
export interface Repository {
  readonly rootUri: vscode.Uri;
  readonly inputBox: { value: string };
}

export interface GitAPI {
  readonly git: { readonly path: string };
  readonly repositories: Repository[];
  readonly state: 'uninitialized' | 'initialized';
  readonly onDidChangeState: vscode.Event<'uninitialized' | 'initialized'>;
}

export interface GitExtension {
  readonly enabled: boolean;
  getAPI(version: 1): GitAPI;
}

export interface Settings {
  model: string;
  temperature: number;
  maxOutputTokens: number;
  maxDiffChars: number;
  language: string;
  useConventionalCommits: boolean;
  matchRecentCommitStyle: boolean;
  systemPromptOverride: string;
  extraInstructions: string;
  diffContextLines: number;
  includeProjectContext: boolean;
  maxContextChars: number;
}

export interface ChangedFile {
  status: string;
  path: string;
  oldPath?: string;
}

export interface DiffPart {
  path: string;
  text: string;
  truncated?: boolean;
  omittedReason?: string;
}

export interface CommitContext {
  staged: boolean;
  branch: string;
  recentCommits: string;
  files: ChangedFile[];
  stat: string;
  diff: string;
  notes: string[];
  supportingContext?: string;
  intent?: string;
}
