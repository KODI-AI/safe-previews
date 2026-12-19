# Safe preview remote: design

## Goal

Give every agent one safe place to publish static site previews on our own GitHub Pages.
Never use a third-party preview host. Never touch the live site (`kosmickiln.com`), DNS or Cloudflare.

## Choices and reasons

- **One previews repo, not one repo per site.** `KODI-AI/safe-previews`. One remote, one workflow, one Pages site, one token, one place to look. A site is just a folder name.
- **Owner `KODI-AI`, public repo.** The `gh` CLI is signed in as `KODI-AI`. GitHub Pages on the free plan serves public repos only; the `YoRe-AI-Solutions` org is also on the free plan with no public repos. Public means previews are world-readable, so the guard is strict: preview folders only, never secrets, logs or live-site config.
- **One branch per preview.** `preview/<site>/<name>` maps to one folder `previews/<site>/<name>/` and one URL. Pushing again updates the same URL. Removing the branch does not remove the published folder; clean `gh-pages` by hand when needed.
- **Publish with a `gh-pages` branch.** The workflow copies only the guarded folder into `<site>/<name>/` on `gh-pages`, regenerates a small root index, and pushes. Pages serves `gh-pages` at `/ (root)`. No custom domain and no `CNAME` ever ship, so the live site cannot be affected.
- **URL formula.** `https://<owner>.github.io/<repo>/<site>/<name>/`. For `KODI-AI/safe-previews` that is `https://kodi-ai.github.io/safe-previews/<site>/<name>/`.

## Layout

```
safe-previews (branch main)
├─ .github/workflows/safe-preview-pages.yml   push to preview/** -> guard -> publish
├─ tools/preview-guard.mjs                    allowlist + secret/config refusal
├─ tools/publish-preview.mjs                  copy folder to gh-pages, refresh index, push
├─ tools/push-preview.mjs                     agent side: guard + push branch with vault token
├─ previews/sample-site/demo/index.html       sample page for the local proof
├─ test/preview.test.mjs                      local tests
└─ docs/SAFE-PREVIEW.md                       this file

safe-previews (branch preview/sample-site/demo)
└─ previews/sample-site/demo/index.html       the only folder that ships

gh-pages (written by the workflow)
├─ index.html                                 list of published previews
├─ .nojekyll
└─ sample-site/demo/index.html                URL: /safe-previews/sample-site/demo/
```

## Branch, folder, URL

| Branch | Folder that ships | Path on `gh-pages` | URL |
| --- | --- | --- | --- |
| `preview/<site>/<name>` | `previews/<site>/<name>/` | `<site>/<name>/` | `https://kodi-ai.github.io/safe-previews/<site>/<name>/` |
| `preview/sample-site/demo` | `previews/sample-site/demo/` | `sample-site/demo/` | `https://kodi-ai.github.io/safe-previews/sample-site/demo/` |

`<site>`: `[a-z0-9][a-z0-9-]{0,31}`. `<name>`: `[a-z0-9][a-z0-9-]{0,39}`.
`index.html` at the top of the folder is required.

## Safety rules (enforced by `preview-guard.mjs` in the workflow and the helpers)

- Only the folder `previews/<site>/<name>/` is copied. Nothing else on the branch ships.
- Static web files only: `.html .htm .css .js .mjs .json .svg .png .jpg .jpeg .gif .webp .avif .ico .woff .woff2 .ttf .otf .mp4 .webm .mp3 .wav .txt .xml .map .webmanifest`.
- Refused names: `.env*`, `.npmrc`, `.netrc`, `.htpasswd`, `id_rsa*`/`id_ed25519*`, `CNAME`, `netlify.toml`, `vercel.json`, `wrangler.*`, `fly.toml`, `render.yaml`, `_redirects`, `_headers`, `Dockerfile`, `compose.yaml`.
- Refused types: `.pem .key .p12 .pfx .crt .cer .log .db .sqlite .sqlite3 .bak .csv .zip`.
- Refused folders: `.git`, `.github`, `node_modules`, `.venv`, `venv`. Symlinks are refused.
- Refused content in text files: GitHub tokens (`ghp_`/`gho_`/`ghs_`/`ghu_`/`ghr_`/`github_pat_`), private key blocks, AWS keys (`AKIA...`), Google API keys (`AIza...`), Slack tokens (`xox...`), Anthropic keys (`sk-ant-...`).
- Limits: 300 files, 15 MB per file, 25 MB total.
- Workflow triggers: push to `preview/**` with changes under `previews/**`, plus a manual re-run of one preview branch. No `pull_request` trigger. `permissions: contents: write` only. One concurrency group so two publishes never race on `gh-pages`.
- Trust boundary: the workflow checks out the default branch for tools and runs `tools-src/tools/publish-preview.mjs` from there. The preview branch is checked out into `preview-data/` as data only, with `persist-credentials: false`, and its code is never run. Only `previews/<site>/<name>/` is copied. Actions are pinned to commit SHAs: `actions/checkout` v4.2.2 and `actions/setup-node` v4.4.0.

## Agent access

- One credential: a **fine-grained personal access token** on `KODI-AI`, repository access **only** `KODI-AI/safe-previews`, permission **Contents: Read and write** (Metadata: Read is automatic; Workflows: No).
- Stored once in the fbmem vault: entry id `github-safe-previews`, env name `SAFE_PREVIEW_TOKEN`, owner `agent`. The secret is entered in a masked prompt and never appears in chat, logs or the repo.
- Any agent uses it through the memory door: `fbmem__gated_run` with `vault_ids: ["github-safe-previews"]`. The vault puts `SAFE_PREVIEW_TOKEN` into that one child process env and scrubs its output; the token never enters the connector env.
- Agent flow inside a clone of `safe-previews`:
  1. `git switch -c preview/<site>/<name>`
  2. put the static files in `previews/<site>/<name>/` (with `index.html`)
  3. commit on the preview branch
  4. run `node tools/push-preview.mjs` through `fbmem__gated_run` with `vault_ids: ["github-safe-previews"]`
  5. the script re-runs the guard, pushes the branch, and prints the preview URL; the workflow publishes it.
- Rotation: create a new PAT, run `vault rotate github-safe-previews` (masked prompt), revoke the old PAT on GitHub.

## Local proof

See `proof/local-proof.txt`: workflow YAML parses; guard, URL, local build, agent push, and gh-pages push-mode (create, merge, unchanged skip) tests pass (`node --test test/preview.test.mjs`); the sample builds to `dist/` with `sample-site/demo/index.html`, root `index.html` and `.nojekyll`.

## Steps only Youni can do

The workbench repo is `D:/kx-workbench/safe-preview-remote-01` (branches `main` and `kx/safe-preview-remote-01` at the same commit; local `preview/sample-site/demo` is one commit on top of `main` for the sample preview). Nothing has been pushed.

### 1. Create the repo and make the first push

```bash
cd "D:/kx-workbench/safe-preview-remote-01"
gh repo create KODI-AI/safe-previews --public --description "Safe static previews on GitHub Pages. Preview folders only." --source . --remote origin --push
```

If `--source ... --push` does not push, run these instead:

```bash
gh repo create KODI-AI/safe-previews --public --description "Safe static previews on GitHub Pages. Preview folders only."
git remote add origin https://github.com/KODI-AI/safe-previews.git
git push -u origin main
```

### 2. Push the sample preview branch (starts the first workflow run)

```bash
git push origin preview/sample-site/demo
```

Wait for the `safe-preview-pages` run to finish green (`gh run list -R KODI-AI/safe-previews -L 5`).
It creates the `gh-pages` branch with `sample-site/demo/index.html`, `.nojekyll` and the root index.

### 3. Turn on Pages (once)

Clicks: repo `KODI-AI/safe-previews` -> Settings -> Pages -> Build and deployment -> Source: **Deploy from a branch** -> Branch: **gh-pages** -> folder **/ (root)** -> Save.

Or one command:

```bash
gh api -X POST repos/KODI-AI/safe-previews/pages -f "source[branch]=gh-pages" -f "source[path]=/"
```

Then open `https://kodi-ai.github.io/safe-previews/sample-site/demo/` and `https://kodi-ai.github.io/safe-previews/`.

### 4. Create the one credential (fine-grained PAT)

Clicks: GitHub -> your avatar -> Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new token.
- Token name: `safe-previews-push`. Expiration: your choice (renew with `vault rotate`).
- Resource owner: `KODI-AI`.
- Repository access: **Only select repositories** -> `KODI-AI/safe-previews`.
- Permissions -> Repository permissions -> **Contents: Read and write**. Leave the rest as is; do not grant Workflows, Administration or Pages write.
- Generate token and copy it once. Do not paste it in chat.

### 5. Put the token in the vault (masked prompt)

```bash
node "C:/Users/Youni/AI MAIN HUB/Freebuff-Memory/mem/fb208.cjs" vault add github-safe-previews --kind token --service github --url https://github.com/KODI-AI/safe-previews --hosts github.com --auth env --env-name SAFE_PREVIEW_TOKEN --owner agent --notes "Fine-grained PAT for KODI-AI/safe-previews Contents read/write; safe preview pushes"
node "C:/Users/Youni/AI MAIN HUB/Freebuff-Memory/mem/fb208.cjs" vault set-secret github-safe-previews
```

The second command opens a masked prompt; paste the token there.
(If the MCP `manage vault` door refuses with `TAINT_CONFIRM_REQUIRED`, run the CLI above in your own terminal.)

### 6. Branch rules (recommended)

The fine-grained PAT is yours: it has write access to this whole repo, and GitHub cannot tell it apart from you. The helpers and the workflow only touch `preview/**` branches and `gh-pages`, and the workflow never runs code from a preview branch.
- Repo -> Settings -> Rules -> New ruleset -> target `main` and `gh-pages`: block branch removal and force pushes, then Save.
- Hard isolation (optional): create a separate GitHub bot account, add it to `KODI-AI/safe-previews` as a collaborator with Write role, create the fine-grained PAT on that account, and add a ruleset rule that restricts updates on `main` and `gh-pages` with bypass for Repository admin only. Then the token cannot push `main` or `gh-pages` even by mistake.
- Remove a stale preview: remove its branch, then rebuild `gh-pages` without `<site>/<name>/` (or edit `gh-pages` by hand).
