// Local tests for the safe-preview guard, publisher and push helper.
// Run: node --test test/preview.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseBranch, previewUrl, guardPreview } from '../tools/preview-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE = process.execPath;
const SAMPLE = path.join(ROOT, 'previews', 'sample-site', 'demo');

function tmp(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `safe-preview-${name}-`));
}

function fixture(files) {
  const dir = tmp('fix');
  const base = path.join(dir, 'previews', 'sample-site', 'demo');
  fs.mkdirSync(base, { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(base, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, body);
  }
  return dir;
}

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout;
}

test('branch name maps to one folder and one URL', () => {
  const t = parseBranch('refs/heads/preview/kosmickiln/hero-test');
  assert.deepEqual(t, { branch: 'preview/kosmickiln/hero-test', site: 'kosmickiln', name: 'hero-test', folder: 'previews/kosmickiln/hero-test' });
  assert.equal(previewUrl(t), 'https://kodi-ai.github.io/safe-previews/kosmickiln/hero-test/');
  assert.equal(previewUrl(t, 'YoRe-AI-Solutions/safe-previews'), 'https://yore-ai-solutions.github.io/safe-previews/kosmickiln/hero-test/');
  for (const bad of ['main', 'preview/only-one', 'preview/Bad/Site', 'preview/site/name/extra', 'feature/site/name', '']) {
    assert.equal(parseBranch(bad), null, bad);
  }
});

test('the sample preview passes the guard', () => {
  const res = guardPreview({ checkoutDir: ROOT, ref: 'preview/sample-site/demo' });
  assert.equal(res.ok, true, JSON.stringify(res.errors));
  assert.equal(res.target.folder, 'previews/sample-site/demo');
  assert.deepEqual(res.files, ['index.html']);
});

test('the guard refuses the wrong folder for the branch', () => {
  const res = guardPreview({ checkoutDir: ROOT, ref: 'preview/sample-site/other' });
  assert.equal(res.ok, false);
  assert.match(res.errors.join('\n'), /missing preview folder previews\/sample-site\/other\//);
});

test('guard refuses secrets, logs and host or live-site config', () => {
  const gh = 'ghp' + '_' + 'A'.repeat(36);
  const begin = '-----BEGIN ' + 'RSA ' + 'PRIVATE KEY-----';
  const aws = 'AKIA' + 'B'.repeat(16);
  const cases = [
    ['.env', 'TOKEN=1', /blocked file name/],
    ['.env.production', 'TOKEN=1', /blocked file name/],
    ['notes.log', 'hello', /blocked file type \.log/],
    ['CNAME', 'kosmickiln.com', /blocked file name/],
    ['netlify.toml', 'x', /blocked file name/],
    ['vercel.json', '{}', /blocked file name/],
    ['wrangler.toml', 'x', /blocked file name/],
    ['_redirects', '/ / 200', /blocked file name/],
    ['deploy.sh', 'echo hi', /not on the static allowlist/],
    ['dump.sqlite', 'x', /blocked file type \.sqlite/],
    ['id_rsa', 'x', /blocked file name/],
    ['node_modules/pkg/index.js', 'x', /folder is not allowed/],
    ['leak.html', `<script>const t = '${gh}';</script>`, /contains a GitHub token/],
    ['key.html', `<p>${begin}</p>`, /contains a private key block/],
    ['aws.html', `<p>${aws}</p>`, /contains an? AWS access key/],
  ];
  for (const [rel, body, want] of cases) {
    const dir = fixture({ 'index.html': '<h1>ok</h1>', [rel]: body });
    try {
      const res = guardPreview({ checkoutDir: dir, ref: 'preview/sample-site/demo' });
      assert.equal(res.ok, false, `${rel} should be refused`);
      assert.match(res.errors.join('\n'), want, rel);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

test('guard requires index.html and allows a real static tree', () => {
  const missing = fixture({ 'page.html': '<h1>no index</h1>' });
  try {
    const bad = guardPreview({ checkoutDir: missing, ref: 'preview/sample-site/demo' });
    assert.equal(bad.ok, false);
    assert.match(bad.errors.join('\n'), /index\.html is required/);
  } finally { fs.rmSync(missing, { recursive: true, force: true }); }
  const good = fixture({ 'index.html': '<h1>hi</h1>', 'assets/app.js': 'console.log(1)', 'assets/site.css': 'body{}', 'img/logo.svg': '<svg></svg>' });
  try {
    const res = guardPreview({ checkoutDir: good, ref: 'preview/sample-site/demo' });
    assert.equal(res.ok, true, JSON.stringify(res.errors));
    assert.deepEqual(res.files, ['assets/app.js', 'assets/site.css', 'img/logo.svg', 'index.html']);
  } finally { fs.rmSync(good, { recursive: true, force: true }); }
});

test('local publish writes only the preview folder and a root index', () => {
  const out = tmp('dist');
  try {
    const r = spawnSync(NODE, [path.join(ROOT, 'tools', 'publish-preview.mjs'), '--ref', 'preview/sample-site/demo', '--checkout', ROOT, '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const info = JSON.parse(r.stdout);
    assert.equal(info.ok, true);
    assert.equal(info.published, 'sample-site/demo');
    assert.equal(info.url, 'https://kodi-ai.github.io/safe-previews/sample-site/demo/');
    assert.equal(fs.existsSync(path.join(out, 'sample-site', 'demo', 'index.html')), true);
    assert.equal(fs.existsSync(path.join(out, '.nojekyll')), true);
    assert.match(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), /href="\.\/sample-site\/demo\/"/);
    assert.deepEqual(fs.readdirSync(out).sort(), ['.nojekyll', 'index.html', 'sample-site']);
    const work = tmp('work');
    try {
      fs.cpSync(SAMPLE, path.join(work, 'previews', 'kosmickiln', 'hero-test'), { recursive: true });
      const r2 = spawnSync(NODE, [path.join(ROOT, 'tools', 'publish-preview.mjs'), '--ref', 'preview/kosmickiln/hero-test', '--checkout', work, '--out', out], { encoding: 'utf8' });
      assert.equal(r2.status, 0, r2.stderr || r2.stdout);
      assert.equal(fs.existsSync(path.join(out, 'kosmickiln', 'hero-test', 'index.html')), true);
      assert.equal(fs.existsSync(path.join(out, 'sample-site', 'demo', 'index.html')), true);
      const idx = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
      assert.match(idx, /\.\/kosmickiln\/hero-test\//);
      assert.match(idx, /\.\/sample-site\/demo\//);
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('push-preview pushes a guarded preview branch and refuses a leaky one', () => {
  const base = tmp('push');
  try {
    const bare = path.join(base, 'remote.git');
    assert.equal(spawnSync('git', ['init', '--bare', '-q', bare], { encoding: 'utf8' }).status, 0);
    const work = path.join(base, 'work');
    fs.mkdirSync(work);
    git(work, ['init', '-q', '-b', 'preview/sample-site/demo']);
    fs.mkdirSync(path.join(work, 'previews', 'sample-site', 'demo'), { recursive: true });
    fs.copyFileSync(path.join(SAMPLE, 'index.html'), path.join(work, 'previews', 'sample-site', 'demo', 'index.html'));
    git(work, ['add', '-A']);
    git(work, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'sample preview']);
    const r = spawnSync(NODE, [path.join(ROOT, 'tools', 'push-preview.mjs'), '--checkout', work, '--remote', bare], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const info = JSON.parse(r.stdout);
    assert.equal(info.ok, true);
    assert.equal(info.branch, 'preview/sample-site/demo');
    assert.equal(info.url, 'https://kodi-ai.github.io/safe-previews/sample-site/demo/');
    assert.match(git(bare, ['for-each-ref', '--format=%(refname)']), /refs\/heads\/preview\/sample-site\/demo/);
    const bad = path.join(base, 'bad');
    fs.mkdirSync(bad);
    git(bad, ['init', '-q', '-b', 'preview/sample-site/leaky']);
    fs.mkdirSync(path.join(bad, 'previews', 'sample-site', 'leaky'), { recursive: true });
    fs.writeFileSync(path.join(bad, 'previews', 'sample-site', 'leaky', 'index.html'), '<h1>x</h1>');
    fs.writeFileSync(path.join(bad, 'previews', 'sample-site', 'leaky', '.env'), 'A=1');
    git(bad, ['add', '-A']);
    git(bad, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'leaky preview']);
    const r2 = spawnSync(NODE, [path.join(ROOT, 'tools', 'push-preview.mjs'), '--checkout', bad, '--remote', bare], { encoding: 'utf8' });
    assert.notEqual(r2.status, 0);
    assert.match(r2.stderr, /blocked file name/);
    assert.doesNotMatch(git(bare, ['for-each-ref', '--format=%(refname)']), /leaky/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('publish-preview push mode writes gh-pages, merges previews, and skips unchanged', () => {
  const base = tmp('pub');
  try {
    const bare = path.join(base, 'remote.git');
    assert.equal(spawnSync('git', ['init', '--bare', '-q', bare], { encoding: 'utf8' }).status, 0);
    const r1 = spawnSync(NODE, [path.join(ROOT, 'tools', 'publish-preview.mjs'), '--ref', 'preview/sample-site/demo', '--checkout', ROOT, '--remote', bare], { encoding: 'utf8' });
    assert.equal(r1.status, 0, r1.stderr || r1.stdout);
    const i1 = JSON.parse(r1.stdout);
    assert.equal(i1.mode, 'push');
    assert.equal(i1.published, 'sample-site/demo');
    const view = path.join(base, 'view');
    const c1 = spawnSync('git', ['clone', '-q', '-b', 'gh-pages', bare, view], { encoding: 'utf8' });
    assert.equal(c1.status, 0, c1.stderr);
    assert.equal(fs.existsSync(path.join(view, 'sample-site', 'demo', 'index.html')), true);
    assert.equal(fs.existsSync(path.join(view, '.nojekyll')), true);
    assert.match(fs.readFileSync(path.join(view, 'index.html'), 'utf8'), /href="\.\/sample-site\/demo\/"/);
    const work = tmp('pubwork');
    try {
      fs.cpSync(SAMPLE, path.join(work, 'previews', 'kosmickiln', 'hero-test'), { recursive: true });
      const r2 = spawnSync(NODE, [path.join(ROOT, 'tools', 'publish-preview.mjs'), '--ref', 'preview/kosmickiln/hero-test', '--checkout', work, '--remote', bare], { encoding: 'utf8' });
      assert.equal(r2.status, 0, r2.stderr || r2.stdout);
      const view2 = path.join(base, 'view2');
      const c2 = spawnSync('git', ['clone', '-q', '-b', 'gh-pages', bare, view2], { encoding: 'utf8' });
      assert.equal(c2.status, 0, c2.stderr);
      assert.equal(fs.existsSync(path.join(view2, 'sample-site', 'demo', 'index.html')), true);
      assert.equal(fs.existsSync(path.join(view2, 'kosmickiln', 'hero-test', 'index.html')), true);
      const idx = fs.readFileSync(path.join(view2, 'index.html'), 'utf8');
      assert.match(idx, /href="\.\/kosmickiln\/hero-test\/"/);
      assert.match(idx, /href="\.\/sample-site\/demo\/"/);
      const r3 = spawnSync(NODE, [path.join(ROOT, 'tools', 'publish-preview.mjs'), '--ref', 'preview/kosmickiln/hero-test', '--checkout', work, '--remote', bare], { encoding: 'utf8' });
      assert.equal(r3.status, 0, r3.stderr || r3.stdout);
      assert.equal(JSON.parse(r3.stdout).changed, false);
    } finally { fs.rmSync(work, { recursive: true, force: true }); }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
