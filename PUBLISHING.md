# Publishing CommitLore to the VS Code Marketplace

This file is excluded from the packaged extension (`.vscodeignore`).

## One-time setup

### 1. Push the repo to GitHub (public)

The README links, icon and badges resolve against `https://github.com/SinghRobinKumar/CommitLore`.
The repository must be **public** so the Marketplace page can show README images.

```powershell
git push -u origin main
```

### 2. Create an Azure DevOps organization and a Personal Access Token (PAT)

1. Go to https://dev.azure.com and sign in with a Microsoft account (create one if needed).
2. Create an organization (any name, e.g. `robin-extensions`).
3. Top right → **User settings** (person icon) → **Personal access tokens** → **New Token**:
   - Name: `vsce`
   - Organization: **All accessible organizations** (important, otherwise publishing fails with 401)
   - Expiration: up to 1 year
   - Scopes: **Custom defined** → **Show all scopes** → **Marketplace → Manage**
4. Copy the token and keep it somewhere safe. You won't see it again.

### 3. Create the publisher

1. Go to https://marketplace.visualstudio.com/manage/createpublisher and sign in with the **same** Microsoft account.
2. **ID** must exactly match `"publisher"` in `package.json`, currently **`singhrobinkumar`**.
   If that ID is taken or you choose another one, update `package.json` **and** the badge/Marketplace links at the top of `README.md`.
3. Name: `Robin` (shown on the Marketplace page). Add a description, website and logo if you like.

### 4. Log in with vsce

```powershell
npx vsce login singhrobinkumar
```

Paste the PAT when prompted.

## Every release

1. Update `CHANGELOG.md` with a new version heading.
2. Run the checks:

   ```powershell
   npm ci
   npm run compile
   npm test
   npm run test:host
   ```

3. Build and inspect the package (optional but recommended):

   ```powershell
   npm run package
   npx vsce ls
   ```

   Install the `.vsix` locally (`code --install-extension commit-lore-0.2.0.vsix`) and try it once.

4. Publish. Either publish the version already in `package.json`:

   ```powershell
   npx vsce publish
   ```

   or let vsce bump the version, commit and tag for you:

   ```powershell
   npx vsce publish patch
   ```

   (`minor` / `major` also work.)

5. Push the commit and tag:

   ```powershell
   git push --follow-tags
   ```

The Marketplace page usually appears within a few minutes at
https://marketplace.visualstudio.com/items?itemName=singhrobinkumar.commit-lore
and you can manage it (stats, unpublish) at https://marketplace.visualstudio.com/manage.

## Alternative: upload manually

Instead of `vsce login` / `vsce publish`, you can run `npm run package` and drag the `.vsix` onto
https://marketplace.visualstudio.com/manage → your publisher → **New extension → Visual Studio Code**.

## Optional: also publish to Open VSX (VSCodium, Cursor, Windsurf, Gitpod)

1. Sign in at https://open-vsx.org with GitHub, sign the publisher agreement and create an access token.
2. Run:

   ```powershell
   npx ovsx create-namespace singhrobinkumar -p <token>
   npx ovsx publish commit-lore-0.2.0.vsix -p <token>
   ```

## Marketplace rules worth knowing

- The icon must be a PNG (SVG icons are rejected); `images/icon.png` is 256×256. Regenerate it with `python scripts/make-icon.py`.
- Images in `README.md` must use **https** URLs or paths relative to a public repository. SVG images are only allowed from trusted badge providers (shields.io is fine).
- A version can be published only once. Bump the version for every upload.
- Screenshots or a GIF of the sparkle → commit message flow make the page convert much better. Put them in `images/` and reference them in the README, e.g. `![Demo](images/demo.gif)`.
