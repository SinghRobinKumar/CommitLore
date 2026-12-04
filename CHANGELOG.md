# Changelog

## 0.2.0 — December 4, 2026

- First Visual Studio Marketplace release, with a new icon and README.
- Rename the extension from CommitMuse to **CommitLore** (`commit-lore`). Commands, settings and the context key now use the `commitLore.*` namespace instead of `geminiCommit.*`; the stored API key must be set again.

## 0.1.0 — October 23, 2026

- Supply wider diff context, bounded tracked package/README excerpts, direct local JS/TS dependencies, and nearby tests.
- Read supporting files from the index for staged generation, preserving the distinction between staged work and unstaged edits.
- Spread large-file diff budgets across visible hunks and prioritize actual edits over unchanged context.
- Focus the writing instructions on concrete behavior, cross-file relationships, grounded motivation and reviewer-relevant details.
- Add **Generate with Intent…** for a per-commit description of the problem or goal.
- Increase the default response budget to 4096 tokens while retaining a single API request and the existing model.
- Add settings for surrounding diff lines, supporting context, and its character budget.

## 0.0.1

- Initial local release with Gemini generation, SecretStorage, repository selection, diff limits, cancellation and commit draft protection.
