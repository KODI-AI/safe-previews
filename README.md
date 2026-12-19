# safe-previews

One static GitHub Pages site for safe previews of our own sites.
Each preview lives on its own branch, ships one folder, and never touches the live site.

- Repo: `KODI-AI/safe-previews` (public, because GitHub Pages on the free plan needs a public repo)
- Pages URL: `https://kodi-ai.github.io/safe-previews/`
- Preview URL: `https://kodi-ai.github.io/safe-previews/<site>/<name>/`

## The one rule

A preview branch `preview/<site>/<name>` ships ONLY the folder `previews/<site>/<name>/`.
The guard (`tools/preview-guard.mjs`) allows static web files only and refuses secrets, logs, private keys, databases, and host or live-site config (`.env`, `CNAME`, `netlify.toml`, `vercel.json`, `wrangler.toml`, `_headers`, `_redirects`, and more).
Nothing else on the branch is published. `index.html` is required at the top of the folder.

## Branch -> folder -> URL

| Branch | Folder on that branch | Published path | Preview URL |
| --- | --- | --- | --- |
| `preview/kosmickiln/hero-test` | `previews/kosmickiln/hero-test/` | `kosmickiln/hero-test/` | `https://kodi-ai.github.io/safe-previews/kosmickiln/hero-test/` |
| `preview/sample-site/demo` | `previews/sample-site/demo/` | `sample-site/demo/` | `https://kodi-ai.github.io/safe-previews/sample-site/demo/` |

Names: lowercase letters, digits and dashes only; site 1-32 chars, name 1-40 chars.
Push again to the same branch to update the same URL.

## How an agent makes a preview

1. Clone the repo and make a branch from `main`:
   `git clone https://github.com/KODI-AI/safe-previews.git`
   `git switch -c preview/<site>/<name>`
2. Put the built static site in `previews/<site>/<name>/` with `index.html` at the top.
3. Commit locally on the preview branch.
4. Push with the vault token, never in chat: call `fbmem__gated_run` with `vault_ids: ["github-safe-previews"]` and run `node tools/push-preview.mjs`.
   The child process gets `SAFE_PREVIEW_TOKEN` in its env only; the script runs the guard, pushes the branch, and prints the preview URL.
5. GitHub Actions `safe-preview-pages` runs on the push and publishes the folder to `gh-pages`.
   Check the run with `gh run list -R KODI-AI/safe-previews -L 5`.

## Files

- `.github/workflows/safe-preview-pages.yml` - on push to `preview/**` (paths `previews/**`): checks out tools from `main`, guards the preview folder, publishes to `gh-pages`
- `tools/preview-guard.mjs` - the allowlist and secret/config rules
- `tools/publish-preview.mjs` - Actions side: copy the guarded folder to `gh-pages/<site>/<name>/`, refresh index, push
- `tools/push-preview.mjs` - agent side: guard + push the preview branch with the vault token
- `previews/sample-site/demo/index.html` - one small sample page used by the local proof
- `docs/SAFE-PREVIEW.md` - the design, the access model, and the steps only Youni can do
- `test/preview.test.mjs` - local tests
- `proof/local-proof.txt` - output of the local proof run

## Local proof

```bash
python -c "import yaml; yaml.safe_load(open('.github/workflows/safe-preview-pages.yml', encoding='utf-8'))"
node --test test/preview.test.mjs
node tools/publish-preview.mjs --ref preview/sample-site/demo --checkout . --out dist
```

## What this setup does not do

- It does not push to kosmickiln.com or change DNS, Cloudflare or the live site.
- It does not store the token in the repo. The token lives in the fbmem vault only.
- It does not publish anything outside `previews/<site>/<name>/`.
