import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const forestDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(forestDir, '..');
const host = '127.0.0.1';
const configuredPort = process.env.PORT;
const port = Number(configuredPort || 8788);
const apiUrl = (process.env.CHRISTMAS_FOREST_API || '').trim();
const allowedFiles = new Map([
  ['/', 'christmas-2026.html'],
  ['/christmas-2026.html', 'christmas-2026.html'],
  ['/christmas-one-piece-special-original-local.html', 'christmas-one-piece-special-original-local.html'],
  ['/christmas-2026.css', 'christmas-2026.css'],
  ['/christmas-2026-editor.css', 'christmas-2026-editor.css'],
  ['/christmas-calendar-core.js', 'christmas-calendar-core.js'],
  ['/christmas-editor-core.js', 'christmas-editor-core.js'],
  ['/christmas-2026.js', 'christmas-2026.js'],
  ['/christmas-forest-client.js', 'christmas-forest-client.js'],
  ['/christmas-forest-admin.html', 'christmas-forest-admin.html'],
  ['/christmas-forest-admin.css', 'christmas-forest-admin.css'],
  ['/christmas-forest-admin.js', 'christmas-forest-admin.js']
]);
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8']
]);

if (apiUrl && !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev$/i.test(apiUrl)) {
  throw new Error('CHRISTMAS_FOREST_API must be an HTTPS workers.dev origin without path, query, or credentials.');
}
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('PORT must be an integer from 1024 to 65535.');
}

const escapeAttribute = value => value.replace(/[&"<>]/g, char => ({
  '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;'
}[char]));

export async function handlePreviewRequest(request, response, {
  root = repoRoot,
  forestApiUrl = apiUrl
} = {}) {
  if (!['GET', 'HEAD'].includes(request.method || '')) {
    response.writeHead(405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' }).end();
    return;
  }

  const pathname = new URL(request.url || '/', `http://${host}:${port}`).pathname;
  const relativeFile = allowedFiles.get(pathname);
  if (!relativeFile) {
    response.writeHead(404, { 'Cache-Control': 'no-store' }).end('Not found');
    return;
  }

  try {
    let body = await readFile(resolve(root, relativeFile));
    if (relativeFile === 'christmas-2026.html' && forestApiUrl) {
      const html = body.toString('utf8').replace(
        /(<meta\s+name="christmas-forest-api"\s+content=")[^"]*("\s*>)/i,
        `$1${escapeAttribute(forestApiUrl)}$2`
      );
      body = Buffer.from(html, 'utf8');
    }
    if (relativeFile === 'christmas-2026.html') {
      body = Buffer.from(body.toString('utf8').replace(
        /<a\b(?=[^>]*\bdata-local-preview-only\b)[^>]*>/i,
        tag => tag.replace(/\s+hidden(?=\s|>)/i, '')
      ), 'utf8');
    }
    response.writeHead(200, {
      'Content-Type': contentTypes.get(extname(relativeFile)),
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(500, { 'Cache-Control': 'no-store' }).end('Preview file unavailable');
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const listen = (candidatePort, fallbackCount = 0) => {
    const server = createServer(handlePreviewRequest);
    server.once('error', error => {
      if (!configuredPort && error.code === 'EADDRINUSE' && fallbackCount < 10) {
        const nextPort = candidatePort + 1;
        console.log(`Preview port ${candidatePort} is in use; trying ${nextPort}.`);
        listen(nextPort, fallbackCount + 1);
        return;
      }
      console.error(`Could not start Christmas preview on 127.0.0.1:${candidatePort} (${error.code || 'server error'}).`);
      process.exitCode = 1;
    });
    server.listen(candidatePort, host, () => {
      console.log(`Christmas local preview: http://${host}:${candidatePort}/christmas-2026.html`);
      console.log(apiUrl ? 'Forest API origin configured from local environment.' : 'Forest API remains disconnected.');
      console.log('Bound to loopback only; no files outside the explicit Christmas preview allowlist are served.');
    });
  };
  listen(port);
}
