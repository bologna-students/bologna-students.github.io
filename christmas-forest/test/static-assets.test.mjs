import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkerAssets } from '../build-worker-assets.mjs';
import { inspectStagingConfig, runPreflight } from '../staging-preflight.mjs';

const forestDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const configPath = resolve(forestDir, 'wrangler.example.toml');
const packageDir = resolve(forestDir, 'staging-assets');

test('builds the Worker asset package from current source and keeps API same-origin', async () => {
  const result = await buildWorkerAssets();
  assert.equal(result.directory, packageDir);

  const index = await readFile(resolve(packageDir, 'index.html'), 'utf8');
  const alias = await readFile(resolve(packageDir, 'christmas-2026.html'), 'utf8');
  const admin = await readFile(resolve(packageDir, 'christmas-forest-admin.html'), 'utf8');
  const adminScript = await readFile(resolve(packageDir, 'christmas-forest-admin.js'), 'utf8');
  const files = await readdir(packageDir);

  assert.equal(index, alias);
  assert.match(index, /\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/i);
  assert.match(index, /id="calendar-action"[^>]*\shidden(?:\s|>)/i);
  for (const anchor of ['workshop', 'forest', 'calendar', 'postoffice']) {
    assert.ok(index.includes(`href="#${anchor}"`) && index.includes(`id="${anchor}"`), anchor);
  }
  assert.doesNotMatch(index, /bologna-christmas-winter-postoffice-staging\./);
  assert.doesNotMatch(index, /data-local-preview-only|christmas-one-piece-special/);
  assert.match(index, /<meta\s+name="christmas-forest-api"\s+content="\."\s*>/i);
  assert.match(index, /id="submit-to-forest"[^>]*disabled/i);
  assert.match(index, /name="robots"\s+content="noindex,nofollow"/i);
  assert.match(index, /data-bundled-from="christmas-forest-client\.js"/);
  assert.match(index, /toForestSubmissionTree/);
  assert.match(adminScript, /\/api\/v1\/admin\/staging-visitor/);
  assert.match(adminScript, /if\(tree\.status==='pending'\)/);
  assert.doesNotMatch(index, /<script\b[^>]*\bsrc=/i);
  assert.doesNotMatch(index, /<link\b[^>]*\brel="stylesheet"/i);
  assert.match(admin, /name="christmas-forest-api"\s+content="\."/);
  for (const page of ['/', '/christmas-2026.html', '/christmas-forest-admin.html']) {
    assert.equal(new URL('./api/v1/config', 'https://forest.example.workers.dev' + page).pathname, '/api/v1/config');
  }
  assert.match(admin, /href="christmas-forest-admin\.css"/);
  assert.match(admin, /src="christmas-forest-admin\.js"/);
  assert.deepEqual(files.sort(), ['_headers', 'christmas-2026.html', 'christmas-forest-admin.css', 'christmas-forest-admin.html', 'christmas-forest-admin.js', 'index.html', 'robots.txt']);
  assert.deepEqual(result.files, ['index.html', 'christmas-2026.html', 'christmas-forest-admin.html', 'christmas-forest-admin.css', 'christmas-forest-admin.js', '_headers', 'robots.txt']);
  for (const content of [index, admin, await readFile(resolve(packageDir, 'christmas-forest-admin.js'), 'utf8')]) {
    assert.doesNotMatch(content, /TURNSTILE_SECRET_KEY|ADMIN_API_TOKEN|SESSION_SECRET/i);
  }
});

test('Staging template routes API and health to Worker while leaving submissions closed', async () => {
  const config = await readFile(configPath, 'utf8');
  const result = inspectStagingConfig(config);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(new Set(result.templateOnly), new Set([
    'workers.dev account subdomain placeholder remains',
    'Turnstile public Site Key placeholder remains',
    'dedicated D1 ID placeholder remains'
  ]));
  assert.match(config, /run_worker_first\s*=\s*\["\/api\/\*",\s*"\/health"\]/);
  assert.match(config, /SUBMISSIONS_OPEN\s*=\s*"false"/);
  assert.match(config, /database_name\s*=\s*"bologna-christmas-forest-staging"/);
  assert.doesNotMatch(config, /^\s*(SESSION_SECRET|TURNSTILE_SECRET_KEY|ADMIN_API_TOKEN)\s*=/im);
});

test('read-only local preflight passes and reports unresolved remote checks as unresolved', async () => {
  const result = await runPreflight(configPath);
  assert.equal(result.ok, true, result.failures?.join('; '));
  assert.equal(result.failures.length, 0);
  assert.ok(result.templateOnly.length >= 3);
});

test('preflight rejects opening submissions or routing API paths to static assets', () => {
  return readFile(configPath, 'utf8').then(config => {
    const opened = inspectStagingConfig(config.replace('SUBMISSIONS_OPEN = "false"', 'SUBMISSIONS_OPEN = "true"'));
    assert.ok(opened.failures.some(message => /submissions/i.test(message)));

    const apiNotRouted = inspectStagingConfig(config.replace('run_worker_first = ["/api/*", "/health"]', 'run_worker_first = ["/health"]'));
    assert.ok(apiNotRouted.failures.some(message => /API and health/i.test(message)));
    const allWorker = inspectStagingConfig(config.replace('["/api/*", "/health"]', '["/api/*", "/health", "/*"]'));
    assert.ok(allWorker.failures.some(message => /API and health/i.test(message)));
    const plainSecret = inspectStagingConfig(config + '\nADMIN_API_TOKEN = "forbidden-test-value"\n');
    assert.ok(plainSecret.failures.some(message => /Secret/i.test(message)));
  });
});
