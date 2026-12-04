<p align="center">
  <img src="images/icon.png" width="128" alt="CommitLore logo">
</p>

<h1 align="center">CommitLore</h1>

<p align="center">
  <b>AI commit messages that explain <i>what</i> changed and <i>why</i> — powered by Google Gemini.</b><br>
  One click in Source Control. You review. You commit.
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=singhrobinkumar.commit-lore"><img src="https://img.shields.io/visual-studio-marketplace/v/singhrobinkumar.commit-lore?label=Marketplace&color=6D28D9" alt="Marketplace version"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=singhrobinkumar.commit-lore"><img src="https://img.shields.io/visual-studio-marketplace/i/singhrobinkumar.commit-lore?color=6D28D9" alt="Installs"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6D28D9" alt="MIT license"></a>
</p>

---

CommitLore reads your Git diff, understands how the changed files relate to each other, and writes a commit message with a concise summary line and a body that describes the concrete behavior change. The message lands in the normal Source Control commit box so you can edit it before committing.

**CommitLore never stages, commits, pushes, or changes your files.**

## Features

- ✨ **One-click generation** — a sparkle button right in the Source Control title bar.
- 🎯 **Generate with Intent** — add a one-line goal ("prevent duplicate orders on double click") so the message explains *why*, while the diff stays the evidence of *what*.
- 🧠 **Context-aware** — includes surrounding lines, project summaries, directly imported local modules, and nearby tests, all within configurable budgets.
- 📐 **Conventional Commits** — `feat(scope): description` by default, and can mirror your repo's recent commit style.
- 🌍 **Any language** — write commit messages in English or any language you choose.
- 🔐 **Your key, kept safe** — your Gemini API key is stored in VS Code SecretStorage, never in `settings.json` or logs.
- 🛡️ **Draft protection** — asks before replacing an existing message, and cancels cleanly with a stop button.
- 📦 **Monorepo / multi-repo friendly** — works per repository, handles renames, initial commits, detached HEADs and binary-only changes.
- 🚫 **No telemetry, no backend** — requests go straight from VS Code to Google's Gemini API.

## Quick start

1. **Install** CommitLore from the Extensions view (`Ctrl+Shift+X`, search *CommitLore*).
2. **Get a free API key** at [Google AI Studio](https://aistudio.google.com/apikey).
3. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) → **CommitLore: Set Gemini API Key** and paste it. (You'll also be prompted on first use.)
4. **Stage** the changes you want to commit in Source Control (`Ctrl+Shift+G`).
5. Click the **✨ sparkle** in the Source Control title bar.
6. **Review** the message in the commit box, tweak if needed, and commit as usual.

> Nothing staged? CommitLore uses your tracked working-tree changes instead and tells you so. Untracked files are excluded until staged.

## Commands

| Command | What it does |
| --- | --- |
| **CommitLore: Generate Commit Message** | Generate from staged changes (sparkle button in Source Control). |
| **CommitLore: Generate with Intent…** | Ask for a short goal first, then generate. Also in Source Control's **…** menu. |
| **CommitLore: Cancel Generation** | Stop all in-flight requests (stop button appears while generating). |
| **CommitLore: Set Gemini API Key** | Store your key securely. |
| **CommitLore: Clear Gemini API Key** | Remove the stored key. |

## Tips for great messages

- **Stage related changes together.** One logical change per commit gives the clearest message.
- **Use *Generate with Intent…* for non-obvious changes.** A short goal turns "changed X" into "changed X so that Y".
- **Tune the style** with `commitLore.extraInstructions`, e.g. `Keep the body to 3–5 bullets. Focus on user-visible behavior.`
- **Large refactors?** Stage a smaller set, or raise `commitLore.maxDiffChars`.
- **Always read the draft.** It's AI output — verify it matches your change before committing.

## Settings

Search for **CommitLore** in Settings (`Ctrl+,`). Every setting can be overridden per repository.

| Setting | Default | Purpose |
| --- | --- | --- |
| `commitLore.model` | `gemini-3.5-flash-lite` | Gemini model ID |
| `commitLore.temperature` | `0.3` | Sampling temperature, 0–2 |
| `commitLore.maxOutputTokens` | `4096` | Output budget, 128–65536 (may include thinking tokens) |
| `commitLore.maxDiffChars` | `60000` | Diff content budget in characters |
| `commitLore.diffContextLines` | `8` | Unchanged lines around each edit, 0–30 |
| `commitLore.includeProjectContext` | `true` | Include bounded project / dependency / test excerpts |
| `commitLore.maxContextChars` | `16000` | Supporting excerpt budget; `0` disables excerpts |
| `commitLore.language` | `English` | Commit message language |
| `commitLore.useConventionalCommits` | `true` | Use `type(scope): description` |
| `commitLore.matchRecentCommitStyle` | `true` | Use the last 10 commit subjects as style examples |
| `commitLore.systemPromptOverride` | *(empty)* | Fully replace the built-in system prompt |
| `commitLore.extraInstructions` | *(empty)* | Append instructions to the built-in prompt |

Model access, quota and billing depend on your Google AI Studio project. If the default model isn't available to you, set `commitLore.model` to one that is — CommitLore never silently falls back to a different model.

## Privacy

When you generate, CommitLore sends the following to **Google's Gemini API** over HTTPS:

- the selected diff with surrounding lines, changed filenames/statuses, branch name and diff stat;
- your optional intent text;
- recent commit subjects (if `matchRecentCommitStyle` is on);
- bounded excerpts of tracked README/package metadata, local JS/TS imports and nearby tests (if `includeProjectContext` is on).

Lockfiles, minified bundles, source maps and binary contents are omitted. Common credential-file paths are excluded from context discovery, but **secrets inside source code are not detected or redacted** — don't use CommitLore on code you aren't allowed to share. Google's data handling depends on your API tier and terms. CommitLore has no telemetry and no server of its own. Generation is disabled in untrusted workspaces.

<details>
<summary><b>Limits and how context is chosen</b></summary>

- Large diffs get fair per-file shares of the budget, with explicit truncation notes; the file list and stat are always kept.
- At most 300 textual file patches are read per generation; the rest are listed as omitted.
- Supporting context: up to 12 excerpts, 80 tracked lookups and 48 KB per file before excerpting. Imports are followed one level deep, JS/TS only.
- Staged generation reads supporting files from the Git index, so unstaged edits don't leak into a staged commit's context.
- Symlinks, untracked files and paths outside the repository are excluded.
- One Gemini request per generation.

</details>

## Requirements

- VS Code 1.90 or newer
- Git, with the built-in Git extension enabled
- A Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey)

Remote setups (WSL, SSH, Dev Containers) install the extension and store the key separately on the remote side.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| No sparkle button | Open a folder that is a Git repository and make sure the workspace is trusted. |
| "Model not found" / 404 | Set `commitLore.model` to a model your Google project can access. |
| 429 / quota errors | You've hit your Gemini rate limit — wait, or check your plan in AI Studio. |
| Message is too short / generic | Stage related changes together, or use **Generate with Intent…**. |
| Wrong key | Run **CommitLore: Clear Gemini API Key**, then set it again. |

## Contributing

Issues and pull requests are welcome on [GitHub](https://github.com/SinghRobinKumar/CommitLore).

```powershell
npm ci
npm run compile
npm test
npm run test:host
```

Press `F5` to open an Extension Development Host. See [TESTING.md](TESTING.md) for the validation checklist.

## License

[MIT](LICENSE)
