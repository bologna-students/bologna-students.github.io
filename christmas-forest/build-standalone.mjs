import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const forestDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(forestDir, '..');
const sourceHtmlPath = resolve(repoRoot, 'christmas-2026.html');
const outputPath = resolve(repoRoot, 'christmas-2026-standalone.html');
const styles = ['christmas-2026.css', 'christmas-2026-editor.css'];
const scripts = ['christmas-calendar-core.js', 'christmas-editor-core.js', 'christmas-2026.js', 'christmas-forest-client.js'];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceExactlyOnce(source, pattern, replacement, label) {
  const matches = source.match(pattern);
  if (!matches || matches.length !== 1) {
    throw new Error(`Expected exactly one ${label} reference in the source page.`);
  }
  return source.replace(pattern, replacement);
}

let html = await readFile(sourceHtmlPath, 'utf8');
const apiTags = html.match(/<meta\s+name="christmas-forest-api"\s+content="[^"]*"\s*>/gi) || [];
if (apiTags.length !== 1) throw new Error('Source page must contain exactly one Forest API base meta tag.');
html = html.replace(apiTags[0], apiTags[0].replace(/content="[^"]*"/i, 'content=""'));
html = html.replace(/<link\b(?=[^>]*\bhref="\/assets\/css\/christmas-bgm\.css")[^>]*>\s*/i, '');
html = html.replace(/<script\b(?=[^>]*\bsrc="\/assets\/js\/christmas-bgm\.js")[^>]*>\s*<\/script>\s*/i, '');

for (const filename of styles) {
  const css = await readFile(resolve(repoRoot, filename), 'utf8');
  if (/<\/style\s/i.test(css)) throw new Error(`Cannot safely inline ${filename}: closing style tag found.`);
  const reference = new RegExp(`<link\\b(?=[^>]*\\bhref="${escapeRegExp(filename)}")(?=[^>]*\\brel="stylesheet")[^>]*>`, 'g');
  html = replaceExactlyOnce(html, reference, `<style data-bundled-from="${filename}">\n${css}\n</style>`, filename);
}

const inlineScripts = [];
for (const filename of scripts) {
  let source = await readFile(resolve(repoRoot, filename), 'utf8');
  source = source.replace(/<\/script/gi, '<\\/script');
  const reference = new RegExp(`<script\\b(?=[^>]*\\bsrc="${escapeRegExp(filename)}")(?=[^>]*\\bdefer(?:\\s|>))[^>]*>\\s*<\\/script>`, 'g');
  html = replaceExactlyOnce(html, reference, `<!-- bundled script: ${filename} -->`, filename);
  inlineScripts.push(`<script data-bundled-from="${filename}">\n${source}\n</script>`);
}

html = html.replace('</body>', `${inlineScripts.join('\n')}\n</body>`);
html = `<!-- Generated from the Christmas source files; edit those sources and rerun the builder. -->\n${html}`;

if (!/<meta\s+name="christmas-forest-api"\s+content=""\s*>/i.test(html)) {
  throw new Error('Standalone preview must keep the Forest API disconnected.');
}
if (!/id="submit-to-forest"[^>]*disabled/i.test(html)) {
  throw new Error('Standalone preview must keep public submissions disabled.');
}
if (/<script\b[^>]*\bsrc=/i.test(html) || /<link\b[^>]*\brel="stylesheet"/i.test(html)) {
  throw new Error('Standalone preview still has a linked script or stylesheet dependency.');
}
if (/<(?:img|iframe|video|audio)\b[^>]*\bsrc=/i.test(html)) {
  throw new Error('Standalone preview still has an external media dependency.');
}
if (/TURNSTILE_SECRET_KEY|ADMIN_API_TOKEN|SESSION_SECRET/i.test(html)) {
  throw new Error('Standalone preview must not contain server secrets.');
}

await writeFile(outputPath, html, 'utf8');
console.log(`Standalone preview written: ${outputPath}`);
console.log(`Embedded ${styles.length} stylesheets and ${scripts.length} scripts; forest API remains disconnected.`);
