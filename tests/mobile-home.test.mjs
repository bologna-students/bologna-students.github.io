import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const home = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const lifeMap = readFileSync(new URL('../life-map.html', import.meta.url), 'utf8');
const mobileCss = readFileSync(new URL('../mobile-home.css', import.meta.url), 'utf8');
const consentJs = readFileSync(new URL('../analytics-consent.js', import.meta.url), 'utf8');
const baseline = execFileSync('git', ['show', 'a73bbdb:index.html'], { cwd: root, encoding: 'utf8' });
const forum = 'https://unibo-anonymous-forum-staging.hongdavid0921.workers.dev/';

function placeCards(html) {
  return [...html.matchAll(/<article[^>]*class="[^"]*\bplace-card\b[^"]*"[^>]*>[\s\S]*?<\/article>/g)].map((match) => match[0]);
}

test('home shortcuts use the four approved public destinations', () => {
  const nav = home.match(/<nav class="mobile-shortcuts"[\s\S]*?<\/nav>/)?.[0] || '';
  const hrefs = [...nav.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(hrefs, ['december-2026.html', 'student-services.html', 'life-map.html', forum]);
  assert.doesNotMatch(nav, /hok-campus|halloween/i);
  assert.match(nav, /校园交流 · 公开 Beta/);
});

test('Christmas entry and current December notice stay available on mobile', () => {
  assert.match(home, /href="december-2026\.html"[^>]*>[\s\S]*?12 月重要事项/);
  assert.match(home, /href="christmas-2026\.html"[^>]*>[\s\S]*?Christmas 2026/);
  assert.match(home, /data-season="christmas-2026"/);
  assert.match(home, /hero-about/);
});

test('all 53 place cards and existing map destinations are unchanged from the release base', () => {
  const current = placeCards(lifeMap);
  const original = placeCards(baseline);
  assert.equal(current.length, 53);
  assert.equal(placeCards(home).length, 0);
  assert.deepEqual(current, original);
  assert.deepEqual(
    [...lifeMap.matchAll(/<section class="category-section" id="category-([1-5])"[^>]*>[\s\S]*?<\/section>/g)]
      .map(([section]) => placeCards(section).length),
    [15, 13, 8, 7, 10]
  );
  assert.match(lifeMap, /id="search" type="search"/);
  assert.match(home, /search\|category-\[1-5\]/);
});

test('both sponsor sections keep the original markup and surrounding placement', () => {
  for (const className of ['sponsor-hero', 'footer-partners']) {
    const section = new RegExp(`<section class="${className}"[\\s\\S]*?<\\/section>`);
    assert.equal(home.match(section)?.[0]?.replace(/\r\n/g, '\n'), baseline.match(section)?.[0]);
  }
  assert.match(home, /<\/nav>\s*<section class="sponsor-hero"/);
  assert.match(home, /<footer>[\s\S]*?<section class="footer-partners"/);
});

test('mobile styles provide two-column shortcuts without hiding the Christmas card or disabling reduced motion', () => {
  assert.match(home, /href="mobile-home\.css"/);
  assert.match(mobileCss, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(mobileCss, /\.hero \.november-entry:not\(\.christmas-entry\)/);
  assert.doesNotMatch(mobileCss, /body\s*\{[^}]*overflow-x\s*:\s*hidden/);
  assert.match(mobileCss, /prefers-reduced-motion:\s*reduce/);
});

test('Umami events remain fixed-name and opt-in, and the public Beta link has no event', () => {
  assert.match(consentJs, /"shortcut-dates":\s*EVENT_NAMES\.shortcutDates/);
  assert.match(consentJs, /readChoice\(\) !== "accepted"/);
  assert.doesNotMatch(consentJs, /shortcutForum|shortcutHalloween/);
  assert.match(navSource(), /data-bologna-analytics="shortcut-food"/);
  assert.doesNotMatch(navSource().match(/<a class="mobile-shortcut forum-shortcut"[^>]*>/)?.[0] || '', /data-bologna-analytics/);
});

function navSource() {
  return home.match(/<nav class="mobile-shortcuts"[\s\S]*?<\/nav>/)?.[0] || '';
}
