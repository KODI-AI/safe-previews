#!/usr/bin/env node
// preview-guard.mjs: the one rule for what may ship to the safe-preview site.
// A preview branch preview/<site>/<name> ships ONLY previews/<site>/<name>/.
// The guard checks that folder: static web files only, no secrets, no logs,
// no host or live-site config. Import it, or run it on a checkout.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_REPO = 'KODI-AI/safe-previews';
export const BRANCH_RE = /^preview\/([a-z0-9][a-z0-9-]{0,31})\/([a-z0-9][a-z0-9-]{0,39})$/;

export const ALLOWED_EXT = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico',
  '.woff', '.woff2', '.ttf', '.otf',
  '.mp4', '.webm', '.mp3', '.wav',
  '.txt', '.xml', '.map', '.webmanifest',
]);
const TEXT_EXT = new Set(['.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.xml', '.map', '.webmanifest']);

// Names that never ship: dotfiles with secrets, private keys, logs, databases,
// and config that belongs to another host or to a live domain.
const BLOCKED_NAME = [
  /^\.env(\..*)?$/i,
  /^\.npmrc$/i, /^\.netrc$/i, /^\.htpasswd$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^CNAME$/i,
  /^netlify\.toml$/i, /^vercel\.json$/i, /^wrangler\.(toml|json|jsonc)$/i,
  /^fly\.toml$/i, /^render\.ya?ml$/i, /^_redirects$/i, /^_headers$/i,
  /^(docker-)?compose\.ya?ml$/i, /^Dockerfile$/i,
];
const BLOCKED_EXT = new Set(['.pem', '.key', '.p12', '.pfx', '.crt', '.cer', '.log', '.db', '.sqlite', '.sqlite3', '.bak', '.csv', '.zip']);
const BLOCKED_DIR = new Set(['.git', '.github', 'node_modules', '.venv', 'venv']);
const SECRET_PATTERNS = [
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{22,}\b/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Slack token', /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
];
export const LIMITS = { maxFiles: 300, maxFileBytes: 15 * 1024 * 1024, maxTotalBytes: 25 * 1024 * 1024 };

export function parseBranch(ref) {
  const clean = String(ref || '').trim().replace(/^refs\/heads\//, '');
  const m = BRANCH_RE.exec(clean);
  if (!m) return null;
  return { branch: clean, site: m[1], name: m[2], folder: `previews/${m[1]}/${m[2]}` };
}

export function previewUrl(target, repo = DEFAULT_REPO) {
  const parts = String(repo || DEFAULT_REPO).split('/');
  const owner = parts[0];
  const name = parts[1];
  if (!owner || !name) throw new Error(`bad repo slug: ${repo}`);
  return `https://${owner.toLowerCase()}.github.io/${name}/${target.site}/${target.name}/`;
}

export function guardPreview({ checkoutDir, ref, limits = LIMITS }) {
  const errors = [];
  const target = parseBranch(ref);
  if (!target) {
    return { ok: false, target: null, errors: [`branch name must match preview/<site>/<name> (lowercase a-z, 0-9, dash): ${ref || '(empty)'}`] };
  }
  const root = path.resolve(checkoutDir);
  const dir = path.join(root, target.folder);
  let st = null;
  try { st = fs.lstatSync(dir); } catch { st = null; }
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    return { ok: false, target, errors: [`missing preview folder ${target.folder}/ (it must match the branch name)`] };
  }
  const files = [];
  let bytes = 0;
  let over = false;
  const walk = (abs, rel) => {
    if (errors.length >= 50 || over) return;
    const entries = fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const childAbs = path.join(abs, ent.name);
      const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      const lst = fs.lstatSync(childAbs);
      if (lst.isSymbolicLink()) { errors.push(`${childRel}: symlinks are not allowed`); continue; }
      if (lst.isDirectory()) {
        if (BLOCKED_DIR.has(ent.name)) { errors.push(`${childRel}/: folder is not allowed`); continue; }
        walk(childAbs, childRel);
        continue;
      }
      if (!lst.isFile()) { errors.push(`${childRel}: not a regular file`); continue; }
      if (BLOCKED_NAME.some((re) => re.test(ent.name))) { errors.push(`${childRel}: blocked file name`); continue; }
      const ext = path.extname(ent.name).toLowerCase();
      if (BLOCKED_EXT.has(ext)) { errors.push(`${childRel}: blocked file type ${ext}`); continue; }
      if (!ALLOWED_EXT.has(ext)) { errors.push(`${childRel}: file type ${ext || '(none)'} is not on the static allowlist`); continue; }
      if (lst.size > limits.maxFileBytes) { errors.push(`${childRel}: ${lst.size} bytes is over the per-file limit`); continue; }
      files.push(childRel);
      bytes += lst.size;
      if (files.length > limits.maxFiles) { over = true; errors.push(`more than ${limits.maxFiles} files`); return; }
      if (bytes > limits.maxTotalBytes) { over = true; errors.push(`more than ${limits.maxTotalBytes} bytes in total`); return; }
      if (TEXT_EXT.has(ext)) {
        const text = fs.readFileSync(childAbs, 'utf8');
        for (const [label, re] of SECRET_PATTERNS) {
          if (re.test(text)) errors.push(`${childRel}: contains a ${label}`);
        }
      }
    }
  };
  walk(dir, '');
  if (!fs.existsSync(path.join(dir, 'index.html'))) errors.push(`${target.folder}/index.html is required at the top of the preview folder`);
  if (errors.length) return { ok: false, target, errors };
  return { ok: true, target, dir, files, count: files.length, bytes };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[(i += 1)] : 'true';
    out[k] = v;
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  const res = guardPreview({ checkoutDir: a.checkout || process.cwd(), ref: a.ref || process.env.PREVIEW_BRANCH || '' });
  if (!res.ok) {
    for (const e of res.errors) console.error(`GUARD: ${e}`);
    process.exit(1);
  }
  console.log(JSON.stringify({
    ok: true, branch: res.target.branch, site: res.target.site, name: res.target.name,
    folder: res.target.folder, files: res.count, bytes: res.bytes,
    url: previewUrl(res.target, a.repo || process.env.GITHUB_REPOSITORY || DEFAULT_REPO),
  }, null, 2));
}
