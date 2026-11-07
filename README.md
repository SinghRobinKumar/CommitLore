# CommitLore — Gemini Commit Messages

Click the sparkle in VS Code Source Control to turn your Git changes into a detailed commit message using your own Gemini API key. Review and edit the result in the normal commit box. **CommitLore never stages, commits, pushes, or changes your files.**

## Install on Windows

Requires VS Code 1.90 or newer, Git, an open Git repository, and a Gemini API key. Node.js is needed only when building the source.

```powershell
code --install-extension "D:\Development\commit-muse\commit-lore-0.1.0.vsix"
```

If `code` is not on PATH, use:

```powershell
& "$env:LOCALAPPDATA\Programs\Microsoft VS Code\bin\code.cmd" --install-extension "D:\Development\commit-muse\commit-lore-0.1.0.vsix"
```

Or open Extensions (`Ctrl+Shift+X`), select **… → Install from VSIX…**, and choose the package. Reload VS Code if prompted. This is a local extension; it is not published to the Marketplace.

## Use

1. Create an API key in [Google AI Studio](https://aistudio.google.com/apikey).
2. Open the Command Palette (`Ctrl+Shift+P`) and run **CommitLore: Set Gemini API Key**. It uses a password input and VS Code SecretStorage, never `settings.json` or logs. You can also wait for the first generation to prompt for the key.
3. Stage the files you intend to commit in Source Control (`Ctrl+Shift+G`).
4. Click the **sparkle** beside the Git repository title, or run **CommitLore: Generate Commit Message**.
5. Review the summary and body in the commit box, then commit manually.

For a more accurate explanation of **why**, run **CommitLore: Generate with Intent…** from the Command Palette or Source Control's **…** menu. Add a short goal such as `Prevent duplicate orders when checkout is clicked twice`. The goal is used as motivation; the diff remains the evidence of what was actually implemented. Escape cancels; an empty answer continues without a goal. The normal sparkle stays a single-click action.

Version 0.1.0 includes eight lines around each edit, small tracked project summaries, directly imported local JS/TS modules and nearby tests. Staged generation reads supporting files from the index, so unstaged edits do not appear in the staged commit's evidence. The prompt connects related changes, explains concrete before/after behavior, separates existing contracts from new changes, and avoids invented motivations or test results. Large files share their budget across visible hunks so later edits are less likely to disappear behind one large early edit.

Generation still uses **one Gemini API request** with the same model. The larger context and increased output budget can consume more tokens; the configured token maximum is a ceiling, not a required response length. Output length adapts to the size of the change.

An existing message requires a modal **Replace** confirmation. A draft edited during generation is protected by another confirmation. To cancel, click the stop button that appears in Source Control or run **CommitLore: Cancel Generation**. The stop command cancels all current CommitLore requests. VS Code's Source Control progress area does not expose its own cancel button.

For multiple repositories, the sparkle uses the clicked repository. The Command Palette uses the active file's innermost repository, or offers a repository picker. With no staged changes, a notification explains that tracked working tree changes are used. **Untracked files are excluded until staged.** Initial commits, renames, detached HEADs, and binary-only changes are supported.

Use **CommitLore: Clear Gemini API Key** to remove the stored key. Remote extension hosts (for example WSL or SSH) have their own extension installation and secret storage.

## Settings

Search for **CommitLore** in Settings. Settings can be customized per repository.

| Setting | Default | Purpose |
| --- | --- | --- |
| `commitLore.model` | `gemini-3.5-flash-lite` | Gemini API model ID |
| `commitLore.temperature` | `0.3` | Sampling temperature, 0–2 |
| `commitLore.maxOutputTokens` | `4096` | Output budget, 128–65536; may include thinking tokens |
| `commitLore.maxDiffChars` | `60000` | Diff content budget, 1000–1000000 characters |
| `commitLore.diffContextLines` | `8` | Unchanged lines around each edit, 0–30 |
| `commitLore.includeProjectContext` | `true` | Include bounded tracked project/dependency/test excerpts |
| `commitLore.maxContextChars` | `16000` | Supporting excerpt budget, 0–60000; 0 disables excerpts |
| `commitLore.language` | `English` | Commit message language |
| `commitLore.useConventionalCommits` | `true` | Use `type(scope): description` |
| `commitLore.matchRecentCommitStyle` | `true` | Supply the last 10 commit subjects as style examples |
| `commitLore.systemPromptOverride` | Empty | Fully replace the system prompt, including extra instructions |
| `commitLore.extraInstructions` | Empty | Append to the built-in prompt |

Example extra instructions: `Keep the body to 3–5 bullets. Focus on user-visible behavior.`

The default model was checked against [Google's model documentation](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) on October 23, 2026. Model access, quota, billing, and availability depend on your Google project. Change the model ID if needed; there is no silent fallback to a different model.

## Context and privacy

Generating sends the selected diff with surrounding lines, changed filenames/statuses, branch, diff stat, optional developer intent, and (if enabled) recent commit subjects to **Google's Gemini API** over HTTPS. With `includeProjectContext` enabled, it also sends bounded excerpts of tracked README/package metadata and local JS/TS imports/tests related to changed files. Set that setting to `false` to disable supporting excerpts. Do not use it on code you are not allowed to share. Avoid sending credentials or other secrets in source: common credential-file paths are excluded from supporting-file discovery, but arbitrary source secrets are not detected or redacted. Google's data handling depends on your API tier and terms. There is no extension telemetry or backend.

Lockfiles, minified bundles, source maps, and binary file contents are omitted. Their changes remain in the inventory and stat. Large textual diffs receive fair per-file shares, with explicit truncation/omission notes. File list and stat are retained outside the diff content budget. At most 300 textual file patches are read per generation; all remaining files are explicitly listed as omitted. Stage a smaller set for detailed messages on larger changes. Up to four Git diff reads run at once, each with a timeout and bounded output.

Supporting discovery is limited to 12 excerpts, 80 tracked lookups, and 48 KB captured per file before excerpting. Symlink index entries, untracked files, binary contents, and paths escaping the repository are excluded. Modules are followed only one import level; only JS/TS local imports and conventional adjacent test filenames are discovered. Other languages still benefit from wider diffs, project overview and the improved prompt. Captures and excerpts may be incomplete; a file hitting the capture limit may still omit later hunks. This is bounded context gathering, not a full repository analysis or a test run.

Generation runs only in a trusted workspace. Model output is a draft; verify it against your changes before committing.

## Build and test

```powershell
npm ci
npm run compile
npm test
npm run test:host
npm run package
```

The strict TypeScript extension is bundled by esbuild into `dist/extension.js`; it uses only VS Code and Node built-ins at runtime, including global `fetch`. Tests use throwaway repositories under `work/`, fake API responses, and an isolated VS Code profile. Set `VSCODE_EXECUTABLE_PATH` for a nonstandard VS Code installation before `npm run test:host`. Press F5 to open an Extension Development Host.

See `TESTING.md` for the validation checklist and any live checks still requiring your API key.
