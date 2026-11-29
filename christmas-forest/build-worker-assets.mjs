import { execFile as execFileCallback } from 'node:child_process';
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFile = promisify(execFileCallback);
const forestDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(forestDir, '..');
const assetsDir = resolve(forestDir, 'staging-assets');
const standaloneBuilder = resolve(forestDir, 'build-standalone.mjs');
const standalonePath = resolve(repoRoot, 'christmas-2026-standalone.html');
const adminFiles = ['christmas-forest-admin.html', 'christmas-forest-admin.css', 'christmas-forest-admin.js'];
const headersFile = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin
  X-Frame-Options: DENY
  X-Robots-Tag: noindex, nofollow
`;

function addNoIndex(html) {
  if (/<meta\s+name="robots"\s+content="noindex,\s*nofollow"\s*>/i.test(html)) return html;
  if (!/<head\b[^>]*>/i.test(html)) throw new Error('Generated page is missing its head element.');
  return html.replace(/<head\b[^>]*>/i, match => `${match}\n  <meta name="robots" content="noindex,nofollow">`);
}

function useSameOriginApi(html, label) {
  const tags = html.match(/<meta\s+name="christmas-forest-api"\s+content="[^"]*"\s*>/gi) || [];
  if (tags.length !== 1) throw new Error(`${label} must contain exactly one Forest API base meta tag.`);
  return html.replace(tags[0], tags[0].replace(/content="[^"]*"/i, 'content="."'));
}

function removeLocalOnlyPreviewLinks(html) {
  return html.replace(/<a\b(?=[^>]*\bdata-local-preview-only\b)[^>]*>[\s\S]*?<\/a>/gi, '');
}

function assertSafePage(html, label) {
  if (!/<meta\s+name="christmas-forest-api"\s+content="\."\s*>/i.test(html)) {
    throw new Error(`${label} must explicitly use the relative same-origin API base.`);
  }
  if (!/name="robots"\s+content="noindex\s*,\s*nofollow"/i.test(html)) {
    throw new Error(`${label} must be marked noindex.`);
  }
  if (/TURNSTILE_SECRET_KEY|ADMIN_API_TOKEN|SESSION_SECRET/i.test(html)) {
    throw new Error(`${label} must not contain Worker Secret identifiers.`);
  }
}

export async function buildWorkerAssets() {
  const expectedDir = resolve(forestDir, 'staging-assets');
  if (assetsDir !== expectedDir || !assetsDir.startsWith(`${forestDir}${sep}`)) {
    throw new Error('Refusing to write outside the generated Christmas staging-assets directory.');
  }

  await execFile(process.execPath, [standaloneBuilder], { cwd: repoRoot, windowsHide: true });
  const standaloneHtml = removeLocalOnlyPreviewLinks(await readFile(standalonePath, 'utf8'));
  const editorHtml = useSameOriginApi(addNoIndex(standaloneHtml), 'Editor page');
  assertSafePage(editorHtml, 'Editor page');

  await rm(assetsDir, { recursive: true, force: true });
  await mkdir(assetsDir, { recursive: true });
  await writeFile(resolve(assetsDir, 'index.html'), editorHtml, 'utf8');
  await writeFile(resolve(assetsDir, 'christmas-2026.html'), editorHtml, 'utf8');
  for (const filename of adminFiles) {
    const sourcePath = resolve(repoRoot, filename);
    const targetPath = resolve(assetsDir, filename);
    await copyFile(sourcePath, targetPath);
    if (filename.endsWith('.html')) {
      const adminHtml = useSameOriginApi(await readFile(targetPath, 'utf8'), 'Admin page');
      await writeFile(targetPath, adminHtml, 'utf8');
      assertSafePage(adminHtml, 'Admin page');
    }
  }

  await writeFile(resolve(assetsDir, '_headers'), headersFile, 'utf8');
  await writeFile(resolve(assetsDir, 'robots.txt'), 'User-agent: *\nDisallow: /\n', 'utf8');

  for (const filename of await readdir(assetsDir)) {
    const content = await readFile(resolve(assetsDir, filename), 'utf8');
    if (/TURNSTILE_SECRET_KEY|ADMIN_API_TOKEN|SESSION_SECRET/i.test(content)) {
      throw new Error(`Generated asset contains a forbidden Worker Secret identifier: ${filename}.`);
    }
  }

  return {
    directory: assetsDir,
    files: ['index.html', 'christmas-2026.html', ...adminFiles, '_headers', 'robots.txt']
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const result = await buildWorkerAssets();
  console.log(`Worker Static Assets package built: ${result.directory}`);
  console.log(`Generated ${result.files.length} allowlisted files. API base is same-origin; submissions remain controlled by Worker configuration.`);
}
