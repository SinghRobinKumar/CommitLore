# Validation — October 23, 2026

Environment: Windows, Node.js 22.23.4, Git 2.56.0.windows.2, VS Code 1.143.1.

## Completed

- `npm run compile`: strict TypeScript check and esbuild bundle passed.
- `npm test`: 32 tests passed, 0 failed, for version 0.1.0. Git cases use actual throwaway repositories under `work/`; Gemini HTTP cases use simulated responses, never a real API key.
- `npm run test:host`: checks extension discovery/activation, all five registered commands, new context/output defaults and SCM menu, built-in Git repository discovery, and writable Git input box in the installed VS Code with an isolated profile. Restores the test input box afterward. The successful run is recorded in `work/host-test-result.json` with the extension version.

| Requested scenario | Completed validation | Live/manual check |
| --- | --- | --- |
| Single repository, staged files | Actual Git fixture; staged patch wins over unstaged edits; command fills the box with simulated Gemini output | Review one real generated message after setting your key |
| Nothing staged | Actual Git fixture; tracked working tree fallback callback fires; untracked files excluded | Confirm notification and intended files in your project |
| Multiple repositories | SCM root selection, nested active file selection, picker, stale root, no-repository errors exercised through VS Code facade | Click the sparkle on each repository in a multi-root workspace |
| Very large diff | 2 MB file plus small file; total 1000-character budget; small patch retained; inventory/stat retained; truncation noted | Optional: compare generated message to a large real change |
| Invalid API key | Simulated API 400 invalid-key response and 401/403 handling | Enter a deliberately invalid key if desired, then restore your real key |
| No network | Simulated fetch network error; readable connection message | Optional: disconnect network and retry |
| Repository without commits | Actual unborn Git repository with staged new files, binary file and lockfile | Generate before the first commit if needed |

Additional automated coverage: NUL-delimited filenames/renames, Unicode, lockfile/minified exclusions, binary omissions, allocation invariants, detached HEAD, literal filenames, no changes, fixed endpoint/key header, HTTP 404/429/500/503, blocked/empty/token-limited responses, response cleanup, thought filtering, full prompt override, SecretStorage flow, cancelled key prompt, explicit request cancellation, overwrite confirmation, and text edited during generation.

Version 0.1.0 coverage additionally checks early/late hunk retention, preference for changed lines over unchanged context, relative-import resolution and sensitive-path filtering, bounded supporting excerpts, package field filtering, accurate background/intent labels, staged supporting snapshots excluding unstaged module/package edits, working-tree supporting snapshots, disabling supporting context, and the intent command making exactly one API request.

Tests verify that context collection leaves the Git index/working tree unchanged and does not create a commit. Only fixture setup creates commits in temporary test repositories.

## Limits of verification

No live Gemini generation was performed: no user API key was supplied. Actual account permissions, model availability for your key, quota, response quality and UI interaction with your own workspace remain to be checked on first use. The requested manual scenarios were covered programmatically as described above; no claim is made that all were manually clicked through.

`work/host-test-result.json` contains the successful extension-host result. `work/` is excluded from the VSIX.
