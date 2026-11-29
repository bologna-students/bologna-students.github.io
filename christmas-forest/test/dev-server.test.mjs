import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { handlePreviewRequest } from '../dev-server.mjs';

async function request(method, url, options) {
  const result = { headers: {}, body: '' };
  const response = {
    writeHead(status, headers = {}) {
      result.status = status;
      result.headers = headers;
      return this;
    },
    end(body = '') {
      result.body = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
      return this;
    }
  };
  await handlePreviewRequest({ method, url }, response, options);
  return result;
}

test('serves the Christmas page and allowlisted assets from the project root', async () => {
  const page = await request('GET', '/christmas-2026.html');
  const css = await request('GET', '/christmas-2026.css');
  const client = await request('GET', '/christmas-forest-client.js');

  assert.equal(page.status, 200);
  assert.match(page.headers['Content-Type'], /^text\/html/);
  assert.match(page.body, /Bologna Christmas 2026/);
  assert.match(css.headers['Content-Type'], /^text\/css/);
  assert.ok(css.body.length > 0);
  assert.match(client.headers['Content-Type'], /^text\/javascript/);
  assert.ok(client.body.length > 0);
});

test('keeps the preview allowlist and read-only method boundary', async () => {
  const privatePage = await request('GET', '/privacy.html');
  const missing = await request('GET', '/not-a-christmas-asset');
  const post = await request('POST', '/christmas-2026.html');

  assert.equal(privatePage.status, 404);
  assert.equal(missing.status, 404);
  assert.equal(post.status, 405);
  assert.equal(post.headers.Allow, 'GET, HEAD');
});

test('supports HEAD without returning a response body', async () => {
  const head = await request('HEAD', '/christmas-2026.html');
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
  assert.ok(Number(head.headers['Content-Length']) > 0);
});

test('injects an optional local Forest API origin without changing the source page', async () => {
  const page = await request('GET', '/christmas-2026.html', {
    forestApiUrl: 'https://forest-staging.example.workers.dev'
  });

  assert.equal(page.status, 200);
  assert.match(page.body, /name="christmas-forest-api" content="https:\/\/forest-staging\.example\.workers\.dev"/);
  assert.match(page.body, /Bologna Christmas 2026/);
});

test('serves only the explicitly allowlisted local original preview route', async t => {
  const root = await mkdtemp(join(tmpdir(), 'christmas-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'christmas-forest'), { recursive: true });
  await writeFile(join(root, 'christmas-one-piece-special-original-local.html'), '<canvas id="c"></canvas>');

  const page = await request('GET', '/christmas-one-piece-special-original-local.html', { root });
  const unlisted = await request('GET', '/christmas-forest/local-private-preview/one-piece-original.html', { root });
  assert.equal(page.status, 200);
  assert.match(page.body, /<canvas id="c"><\/canvas>/);
  assert.equal(unlisted.status, 404);
});

test('local preview link is enabled only by the loopback preview server', async t => {
  const root = await mkdtemp(join(tmpdir(), 'christmas-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'christmas-2026.html'), '<a data-local-preview-only hidden href="christmas-one-piece-special-original-local.html">local preview</a>');

  const page = await request('GET', '/christmas-2026.html', { root });
  assert.match(page.body, /data-local-preview-only[^>]*href="christmas-one-piece-special-original-local\.html"/);
  assert.doesNotMatch(page.body, /data-local-preview-only hidden/);
});
