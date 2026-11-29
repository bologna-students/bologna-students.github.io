import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const core = require(resolve(root, 'christmas-editor-core.js'));

test('editor history supports undo/redo and clears redo after a new edit', () => {
  const history = new core.History(50);
  assert.equal(history.canUndo, false);
  assert.equal(history.record('{"ornaments":[]}', '{"ornaments":[1]}'), true);
  assert.equal(history.canUndo, true);
  assert.equal(history.undo('{"ornaments":[1]}'), '{"ornaments":[]}');
  assert.equal(history.canRedo, true);
  assert.equal(history.redo('{"ornaments":[]}'), '{"ornaments":[1]}');
  assert.equal(history.undo('{"ornaments":[1]}'), '{"ornaments":[]}');
  assert.equal(history.record('{"ornaments":[]}', '{"ornaments":[2]}'), true);
  assert.equal(history.canRedo, false);
  assert.equal(history.redo('{"ornaments":[2]}'), null);
});

test('editor history ignores no-op snapshots and respects its bounded limit', () => {
  const history = new core.History(2);
  assert.equal(history.record('same', 'same'), false);
  history.record('a', 'b');
  history.record('b', 'c');
  history.record('c', 'd');
  assert.equal(history.undo('d'), 'c');
  assert.equal(history.undo('c'), 'b');
  assert.equal(history.undo('b'), null);
});

test('ornament pointer positions clamp to the tree silhouette', () => {
  assert.deepEqual(core.clampTreePoint(-100, 100), { x: 246.56, y: 196 });
  assert.deepEqual(core.clampTreePoint(1000, 900), { x: 505, y: 528 });
});

test('forest submission maps editor fields and supports retrying a stored submission', () => {
  const draft = {
    title: 'Staging tree',
    wish: 'Warm wishes',
    tree: 'forest',
    scene: 'night',
    lights: true,
    ornaments: [{ id: 'ornament_1', type: 'star' }],
  };
  const expected = {
    title: 'Staging tree',
    wish: 'Warm wishes',
    treeStyle: 'forest',
    sceneStyle: 'night',
    lights: true,
    ornaments: [{ id: 'ornament_1', type: 'star' }],
  };
  assert.deepEqual(core.toForestSubmissionTree(draft), expected);
  assert.deepEqual(core.toForestSubmissionTree(expected), expected);
  assert.equal(core.toForestSubmissionTree(null), null);
});

test('page wires editor history before the workshop script and retains the local draft key', async () => {
  const [html, editor] = await Promise.all([
    readFile(resolve(root, 'christmas-2026.html'), 'utf8'),
    readFile(resolve(root, 'christmas-2026.js'), 'utf8'),
  ]);
  assert.ok(html.indexOf('christmas-editor-core.js') < html.indexOf('christmas-2026.js'));
  assert.match(editor, /bologna_christmas_workshop_2026_v1/);
  assert.match(editor, /history\.record\(before,snapshot\(\)\)/);
  assert.match(editor, /history\.undo\(snapshot\(\)\)/);
  assert.match(editor, /history\.redo\(snapshot\(\)\)/);
});

test('mobile palette scrolls horizontally while canvas and page retain vertical gestures', async () => {
  const css = await readFile(resolve(root, 'christmas-2026-editor.css'), 'utf8');
  const baseCss = await readFile(resolve(root, 'christmas-2026.css'), 'utf8');
  assert.match(css, /\.mobile-editor-dock \.ornament-grid\{[^}]*overflow-x:auto/);
  assert.match(css, /\.mobile-editor-dock \.ornament-grid\{[^}]*touch-action:pan-x pan-y/);
  assert.match(css, /\.draggable-ornament\{touch-action:none\}/);
  assert.match(baseCss, /\.canvas-frame svg\{[^}]*touch-action:auto/);
});

test('PNG export and local draft persistence remain wired', async () => {
  const editor = await readFile(resolve(root, 'christmas-2026.js'), 'utf8');
  assert.match(editor, /function exportPNG\(/);
  assert.match(editor, /output\.toBlob\(/);
  assert.match(editor, /localStorage\.setItem\(STORAGE_KEY/);
  assert.match(editor, /addEventListener\('pagehide'/);
});

test('failed forest mutations reset one-use Turnstile tokens and keep report idempotency stable', async () => {
  const [client, admin] = await Promise.all([
    readFile(resolve(root, 'christmas-forest-client.js'), 'utf8'),
    readFile(resolve(root, 'christmas-forest-admin.js'), 'utf8'),
  ]);
  assert.match(client, /function resetCaptcha\(/);
  assert.match(client, /resetCaptcha\('forest-submit-captcha'/);
  assert.match(client, /resetCaptcha\('forest-action-captcha'/);
  assert.match(client, /resetCaptcha\('forest-privacy-captcha'/);
  assert.match(client, /function idempotency\(name\)\{const key=IDEM_PREFIX\+name;let value='';try\{value=localStorage\.getItem\(key\)/);
  assert.match(admin, /window\.turnstile\.reset\(widget\)/);
});

test('export promises time out without hanging controls, preserve successful results and reject original errors',async()=>{assert.equal(await core.withTimeout(Promise.resolve('png-ready'),50),'png-ready');await assert.rejects(core.withTimeout(new Promise(()=>{}),5),/export_timeout/);await assert.rejects(core.withTimeout(Promise.reject(new Error('canvas_unavailable')),50),/canvas_unavailable/);});
