#!/usr/bin/env node
// publish-preview.mjs: publish ONE guarded preview folder.
// Local proof:  node tools/publish-preview.mjs --ref preview/sample-site/demo --checkout . --out dist
// Local push:   node tools/publish-preview.mjs --ref preview/sample-site/demo --checkout . --remote <bare-repo>
// In Actions:   node tools/publish-preview.mjs --ref "$PREVIEW_BRANCH" --checkout preview-data
// The Actions path fetches the gh-pages branch, replaces <site>/<name>/ with the
// guarded folder, refreshes the root index, commits and pushes with GITHUB_TOKEN.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { guardPreview, previewUrl, DEFAULT_REPO } from './preview-guard.mjs';

function arg(argv, name, fallback = '') {
  const hit = argv.findIndex((v) => v === `--${name}` || v.startsWith(`--${name}=`));
  if (hit < 0) return fallback;
  const cur = argv[hit];
  if (cur.includes('=')) return cur.slice(cur.indexOf('=') + 1);
  return argv[hit + 1] != null && !argv[hit + 1].startsWith('--') ? argv[hit + 1] : 'true';
}

function scrub(value, secrets) {
  let out = String(value == null ? '' : value);
  for (const s of secrets) { if (s) out = out.split(s).join('***'); }
  return out;
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) {
    const detail = `${r.stdout || ''}${r.stderr || ''}`.trim();
    throw new Error(`git ${args[0]} failed (${r.status}): ${detail}`);
  }
  return r.stdout || '';
}

function writeIndex(treeDir) {
  const items = [];
  for (const site of fs.readdirSync(treeDir, { withFileTypes: true })) {
    if (!site.isDirectory() || site.name.startsWith('.')) continue;
    for (const name of fs.readdirSync(path.join(treeDir, site.name), { withFileTypes: true })) {
      if (!name.isDirectory() || name.name.startsWith('.')) continue;
      if (fs.existsSync(path.join(treeDir, site.name, name.name, 'index.html'))) {
        items.push({ site: site.name, name: name.name });
      }
    }
  }
  items.sort((a, b) => `${a.site}/${a.name}`.localeCompare(`${b.site}/${b.name}`));
  const rows = items.map((p) => `    <li><a href="./${p.site}/${p.name}/">${p.site} / ${p.name}</a></li>`).join('\n');
  const html = [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Safe previews</title>',
    '<style>body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1rem}</style>',
    '</head><body>',
    '<h1>Safe previews</h1>',
    '<p>Static previews only. No live site, no secrets, no logs.</p>',
    rows ? `<ul>\n${rows}\n</ul>` : '<p>No previews published yet.</p>',
    '</body></html>',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(treeDir, 'index.html'), html);
}

function publishInto(treeDir, res) {
  const dest = path.join(treeDir, res.target.site, res.target.name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(res.dir, dest, { recursive: true, dereference: false });
  fs.writeFileSync(path.join(treeDir, '.nojekyll'), '');
  writeIndex(treeDir);
  return dest;
}

function main() {
  const argv = process.argv.slice(2);
  const ref = arg(argv, 'ref', process.env.PREVIEW_BRANCH || process.env.GITHUB_REF_NAME || '');
  const checkout = path.resolve(arg(argv, 'checkout', process.cwd()));
  const repo = arg(argv, 'repo', process.env.GITHUB_REPOSITORY || DEFAULT_REPO);
  const out = arg(argv, 'out', '');
  const remote = arg(argv, 'remote', '');
  const res = guardPreview({ checkoutDir: checkout, ref });
  if (!res.ok) {
    for (const e of res.errors) console.error(`GUARD: ${e}`);
    process.exit(1);
  }
  const url = previewUrl(res.target, repo);
  if (out) {
    const treeDir = path.resolve(checkout, out);
    fs.mkdirSync(treeDir, { recursive: true });
    publishInto(treeDir, res);
    console.log(JSON.stringify({
      ok: true, mode: 'local-out', branch: res.target.branch, site: res.target.site, name: res.target.name,
      source: res.target.folder, dist: treeDir, published: `${res.target.site}/${res.target.name}`,
      files: res.count, bytes: res.bytes, url,
    }, null, 2));
    return;
  }
  const token = process.env.GITHUB_TOKEN || '';
  if (!remote && !token) {
    console.error('GITHUB_TOKEN is required to publish to gh-pages (or pass --out <dir> or --remote <url|path>)');
    process.exit(1);
  }
  const fetchUrl = remote || `https://github.com/${repo}.git`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-preview-'));
  try {
    git(['init', '-q', '-b', 'gh-pages'], tmp);
    git(['remote', 'add', 'origin', fetchUrl], tmp);
    const fetched = spawnSync('git', ['fetch', 'origin', 'gh-pages'], { cwd: tmp, encoding: 'utf8' });
    if (fetched.status === 0) git(['checkout', '-q', '-B', 'gh-pages', 'FETCH_HEAD'], tmp);
    publishInto(tmp, res);
    git(['add', '-A'], tmp);
    const diff = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: tmp, encoding: 'utf8' });
    if (diff.status === 0) {
      console.log(JSON.stringify({ ok: true, mode: 'push', branch: res.target.branch, url, changed: false }, null, 2));
      return;
    }
    git(['-c', 'user.name=safe-preview-bot', '-c', 'user.email=safe-preview-bot@users.noreply.github.com',
      'commit', '-q', '-m', `preview(${res.target.site}/${res.target.name}): publish ${res.target.branch}`], tmp);
    const pushUrl = remote || `https://x-access-token:${token}@github.com/${repo}.git`;
    const pushed = spawnSync('git', ['push', '-q', pushUrl, 'HEAD:refs/heads/gh-pages'], { cwd: tmp, encoding: 'utf8' });
    if (pushed.status !== 0) {
      throw new Error(`git push failed (${pushed.status}): ${scrub(`${pushed.stdout || ''}${pushed.stderr || ''}`.trim(), [token])}`);
    }
    console.log(JSON.stringify({
      ok: true, mode: 'push', branch: res.target.branch, published: `${res.target.site}/${res.target.name}`,
      files: res.count, bytes: res.bytes, url,
    }, null, 2));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

try { main(); } catch (e) { console.error(String(e && e.message ? e.message : e)); process.exit(1); }
