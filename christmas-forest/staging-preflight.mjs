import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const forestDir = dirname(fileURLToPath(import.meta.url));
const defaultConfig = resolve(forestDir, 'wrangler.example.toml');
const assetDir = resolve(forestDir, 'staging-assets');
const requiredAssets = new Set([
  'index.html',
  'christmas-2026.html',
  'christmas-forest-admin.html',
  'christmas-forest-admin.css',
  'christmas-forest-admin.js',
  '_headers',
  'robots.txt'
]);

function section(text, name) {
  let active = false;
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    const header = line.trim().match(/^\[\[?([A-Za-z0-9_.-]+)\]\]?$/);
    if (header) {
      active = header[1] === name;
      continue;
    }
    if (active) lines.push(line);
  }
  return lines.join('\n');
}

function assignment(block, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = block.match(new RegExp(`^\\s*${escaped}\\s*=\\s*(.+?)\\s*$`, 'm'));
  if (!match) return null;
  const raw = match[1];
  if (raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1);
  if (raw.startsWith('[') && raw.endsWith(']')) return raw.slice(1, -1).split(',').map(value => value.trim().replace(/^"|"$/g, '')).filter(Boolean);
  return raw;
}

export function inspectStagingConfig(configText) {
  const vars = section(configText, 'vars');
  const assets = section(configText, 'assets');
  const database = section(configText, 'd1_databases');
  const failures = [];
  const templateOnly = [];

  if (assignment(configText, 'name') !== 'bologna-christmas-forest-staging') failures.push('Worker name is not the isolated Christmas Staging name.');
  if (assignment(configText, 'main') !== 'src/index.js') failures.push('Worker entry point does not match the existing Forest Worker.');
  if (assignment(configText, 'workers_dev') !== 'true') failures.push('workers.dev must be explicitly enabled for the isolated preview.');
  if (assignment(assets, 'directory') !== './staging-assets') failures.push('Static asset directory is not the generated Staging package.');
  const workerFirst = assignment(assets, 'run_worker_first');
  if (!Array.isArray(workerFirst) || workerFirst.length !== 2 || !workerFirst.includes('/api/*') || !workerFirst.includes('/health')) {
    failures.push('API and health paths must explicitly run through the Worker first.');
  }
  if (assignment(vars, 'SUBMISSIONS_OPEN') !== 'false') failures.push('Submissions must remain closed.');
  if (assignment(database, 'binding') !== 'FOREST_DB' || assignment(database, 'database_name') !== 'bologna-christmas-forest-staging') {
    failures.push('D1 binding does not point to the dedicated Christmas Staging database.');
  }
  if (/^\s*(SESSION_SECRET|TURNSTILE_SECRET_KEY|ADMIN_API_TOKEN)\s*=/im.test(configText)) {
    failures.push('A Worker Secret name is configured as a plain Wrangler variable.');
  }

  const origin = assignment(vars, 'PUBLIC_ORIGIN');
  const hostname = assignment(vars, 'PUBLIC_HOSTNAME');
  let originUrl = null;
  try { originUrl = new URL(origin); } catch { /* checked below */ }
  if (!originUrl || originUrl.protocol !== 'https:' || originUrl.origin.toLowerCase() !== origin.toLowerCase() || originUrl.hostname.toLowerCase() !== String(hostname).toLowerCase() || !originUrl.hostname.startsWith('bologna-christmas-forest-staging.') || !originUrl.hostname.endsWith('.workers.dev')) {
    failures.push('Public origin and hostname must match the HTTPS workers.dev Staging origin.');
  }
  if (originUrl?.hostname.toLowerCase().includes('replace_with_account_subdomain')) templateOnly.push('workers.dev account subdomain placeholder remains');
  if (assignment(vars, 'TURNSTILE_SITE_KEY') === 'SET_A_STAGING_WIDGET_SITE_KEY') templateOnly.push('Turnstile public Site Key placeholder remains');
  const databaseId = assignment(database, 'database_id');
  if (typeof databaseId === 'string' && databaseId.startsWith('REPLACE_ONLY_AFTER_SEPARATE_STAGING_APPROVAL')) templateOnly.push('dedicated D1 ID placeholder remains');
  else if (typeof databaseId !== 'string' || !/^[0-9a-f-]{36}$/i.test(databaseId)) failures.push('D1 ID must be a UUID or the documented approval placeholder.');

  return { failures, templateOnly };
}

export async function runPreflight(configPath = defaultConfig) {
  const [configText, assets] = await Promise.all([
    readFile(resolve(configPath), 'utf8'),
    readdir(assetDir)
  ]);
  const result = inspectStagingConfig(configText);
  const actual = new Set(assets);
  for (const filename of requiredAssets) if (!actual.has(filename)) result.failures.push(`Generated package is missing a required static asset: ${filename}.`);
  for (const filename of actual) if (!requiredAssets.has(filename)) result.failures.push('Generated package contains an unreviewed file.');

  for (const filename of actual) {
    const content = await readFile(resolve(assetDir, filename), 'utf8');
    if (/TURNSTILE_SECRET_KEY|ADMIN_API_TOKEN|SESSION_SECRET/i.test(content)) result.failures.push('Generated package contains a forbidden Worker Secret reference.');
  }

  for (const filename of ['index.html', 'christmas-2026.html', 'christmas-forest-admin.html']) {
    const html = await readFile(resolve(assetDir, filename), 'utf8');
    if (filename !== 'christmas-forest-admin.html' && !/<meta\s+name="christmas-forest-api"\s+content="\."\s*>/i.test(html)) result.failures.push(`${filename} does not use the relative same-origin API base.`);
    if (!/name="robots"\s+content="noindex\s*,\s*nofollow"/i.test(html)) result.failures.push(`${filename} is missing noindex metadata.`);
    if (/data-local-preview-only|christmas-one-piece-special|one-piece-original-local/i.test(html)) result.failures.push(`${filename} contains a local-only fan preview reference.`);
  }

  const headers = await readFile(resolve(assetDir, '_headers'), 'utf8');
  if (!/Referrer-Policy:\s*strict-origin/i.test(headers) || !/X-Robots-Tag:\s*noindex,\s*nofollow/i.test(headers)) {
    result.failures.push('Static asset security headers are incomplete.');
  }
  const adminHtml = await readFile(resolve(assetDir, 'christmas-forest-admin.html'), 'utf8');
  if (!/href="christmas-forest-admin\.css"/.test(adminHtml) || !/src="christmas-forest-admin\.js"/.test(adminHtml)) {
    result.failures.push('Admin page references missing same-origin assets.');
  }
  if (result.failures.length) return { ...result, ok: false };
  return { ...result, ok: true };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const configPath = process.argv[2] ? resolve(process.argv[2]) : defaultConfig;
  const result = await runPreflight(configPath);
  if (!result.ok) {
    for (const failure of result.failures) console.error(`FAIL: ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('PASS: local Staging config and Worker Static Assets package are structurally valid.');
    if (result.templateOnly.length) console.log(`TEMPLATE ONLY: ${result.templateOnly.join('; ')}.`);
    console.log('NOT CHECKED: Cloudflare plan/usage, resource availability, stored Secrets, remote migration, and real Siteverify.');
    console.log('This command is read-only and does not contact Cloudflare or deploy.');
  }
}
