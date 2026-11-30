import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { createCardExportGuard } = require('../assets/js/card-export-guard.js');
const treePage = readFileSync(new URL('../creative-lab/your-christmas-tree.html', import.meta.url), 'utf8');

function fixture() {
  const nodes = Object.fromEntries(
    ['#card-preview', '#card-image', '#card-download', '#exportCard'].map(selector => [selector, {
      hidden: selector === '#card-preview',
      disabled: false,
      attrs: {},
      download: '',
      removeAttribute(key) { delete this.attrs[key]; },
      get src() { return this.attrs.src || ''; },
      set src(value) { this.attrs.src = value; },
      get href() { return this.attrs.href || ''; },
      set href(value) { this.attrs.href = value; }
    }])
  );
  const revoked = [];
  let sequence = 0;
  const guard = createCardExportGuard({
    query: selector => nodes[selector] || null,
    createUrl: () => `blob:${++sequence}`,
    revoke: url => revoked.push(url)
  });
  return { guard, nodes, revoked };
}

test('a late toBlob callback from tree A cannot restore tree A after switching to B', () => {
  const { guard, nodes, revoked } = fixture();

  const tokenA = guard.begin();
  assert.equal(guard.publish(tokenA, { blob: 'A' }, 'aaaaaaaa'), true);
  assert.equal(nodes['#card-preview'].hidden, false);
  assert.match(nodes['#card-download'].download, /^bologna-christmas-tree-aaaaaaaa\.png$/);
  const urlA = guard.previewUrl;

  // Tree B is selected while A is still encoding: preview/link clear at once.
  const tokenB = guard.begin();
  assert.equal(nodes['#card-preview'].hidden, true);
  assert.equal(nodes['#card-image'].attrs.src, undefined);
  assert.equal(nodes['#card-download'].attrs.href, undefined);
  assert.ok(revoked.includes(urlA), 'old Blob URL must be released');

  // A's callback finally arrives: it must be rejected without touching the DOM.
  assert.equal(guard.accepts(tokenA), false);
  assert.equal(guard.publish(tokenA, { blob: 'A' }, 'aaaaaaaa'), false);
  assert.equal(nodes['#card-preview'].hidden, true);
  assert.equal(guard.previewUrl, '');

  // B's callback still works.
  assert.equal(guard.publish(tokenB, { blob: 'B' }, 'bbbbbbbb'), true);
  assert.match(nodes['#card-download'].download, /^bologna-christmas-tree-bbbbbbbb\.png$/);
});

test('same seed with a different style uses a different export token', () => {
  const { guard, nodes } = fixture();
  const spiral = guard.begin();
  guard.publish(spiral, { blob: 'spiral' }, 'cafebabe');
  const aurora = guard.begin(); // style toggle calls newTree -> invalidate/begin
  assert.notEqual(aurora, spiral);
  assert.equal(guard.accepts(spiral), false);
  assert.equal(nodes['#card-preview'].hidden, true);
  assert.equal(guard.publish(spiral, { blob: 'spiral' }, 'cafebabe'), false);
  assert.equal(guard.publish(aurora, { blob: 'aurora' }, 'cafebabe'), true);
  assert.match(nodes['#card-download'].download, /cafebabe/);
});

test('the tree page actually routes changes and exports through the guard', () => {
  assert.match(treePage, /function newTree\(seed[\s\S]{0,160}cardGuard\.invalidate\(\)/);
  assert.match(treePage, /const token = cardGuard\.begin\(\)/);
  assert.match(treePage, /if \(!cardGuard\.accepts\(token\)\) return/);
  assert.doesNotMatch(treePage, /cardPreviewUrl/);
});
