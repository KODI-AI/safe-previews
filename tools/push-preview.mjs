#!/usr/bin/env node
// push-preview.mjs: agent-side publish. Run on a preview/<site>/<name> branch
// with the files under previews/<site>/<name>/. It checks the guard, then pushes
// the branch to the safe-previews repo with SAFE_PREVIEW_TOKEN (vault env only).
// The push starts the safe-preview-pages workflow; the preview URL is printed.
// Usage: node tools/push-preview.mjs [--checkout .] [--repo KODI-AI/safe-previews] [--remote <url-or-path>] [--force]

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

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args[0]} failed (${r.status}): ${String(r.stderr || r.stdout || '').trim()}`);
  return String(r.stdout || '').trim();
}

const argv = process.argv.slice(2);
const checkout = path.resolve(arg(argv, 'checkout', process.cwd()));
const repo = arg(argv, 'repo', process.env.SAFE_PREVIEW_REPO || DEFAULT_REPO);
const remote = arg(argv, 'remote', '');
const force = argv.includes('--force');

try {
  const branch = git(['symbolic-ref', '--short', 'HEAD'], checkout);
  const res = guardPreview({ checkoutDir: checkout, ref: branch });
  if (!res.ok) {
    for (const e of res.errors) console.error(`GUARD: ${e}`);
    process.exit(1);
  }
  let target = remote;
  const secrets = [];
  if (!target) {
    const token = process.env.SAFE_PREVIEW_TOKEN || process.env.GITHUB_TOKEN || '';
    if (!token) {
      console.error('SAFE_PREVIEW_TOKEN is not set. Run this through fbmem gated_run with vault_ids ["github-safe-previews"].');
      process.exit(1);
    }
    secrets.push(token);
    target = `https://x-access-token:${token}@github.com/${repo}.git`;
  }
  const args = ['push', ...(force ? ['--force'] : []), target, `HEAD:refs/heads/${res.target.branch}`];
  const pushed = spawnSync('git', args, { cwd: checkout, encoding: 'utf8' });
  if (pushed.status !== 0) {
    let detail = `${pushed.stdout || ''}${pushed.stderr || ''}`.trim();
    for (const s of secrets) detail = detail.split(s).join('***');
    throw new Error(`push failed (${pushed.status}): ${detail}`);
  }
  console.log(JSON.stringify({
    ok: true, branch: res.target.branch, folder: res.target.folder, files: res.count, bytes: res.bytes,
    url: previewUrl(res.target, repo),
    note: 'GitHub Actions will publish this branch; the URL is live after the workflow turns green.',
  }, null, 2));
} catch (e) {
  console.error(String(e && e.message ? e.message : e));
  process.exit(1);
}
