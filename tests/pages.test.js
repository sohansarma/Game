// The site's plain pages (about, contact, terms, privacy, game guides, sitemap)
// are built by scripts/build-pages.mjs. They must be up to date, cover every
// game and carry what an ad network's review looks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const { PAGES } = await import('../scripts/build-pages.mjs');
const { ARCADE } = await import('../public/js/arcade/index.js');

test('built pages are up to date (run: node scripts/build-pages.mjs)', () => {
  for (const [file, html] of PAGES) {
    const p = path.join(ROOT, file);
    assert.ok(existsSync(p), `${file} exists`);
    assert.equal(readFileSync(p, 'utf8'), html, `${file} is stale`);
  }
});

test('every game has a guide page in the sitemap', () => {
  const sitemap = PAGES.get('sitemap.xml');
  for (const g of ARCADE) {
    assert.ok(PAGES.has(`games/${g.id}.html`), `guide for ${g.id}`);
    assert.ok(sitemap.includes(`/games/${g.id}</loc>`), `${g.id} in sitemap`);
    assert.ok(PAGES.get(`games/${g.id}.html`).includes(`href="/#play-${g.id}"`), `play link for ${g.id}`);
  }
  assert.match(readFileSync(path.join(ROOT, 'robots.txt'), 'utf8'), /Sitemap: https:\/\/tidepop\.in\/sitemap\.xml/);
});

test('about, contact, privacy and terms are complete', () => {
  for (const f of ['about.html', 'contact.html', 'privacy.html', 'terms.html']) {
    const html = PAGES.get(f);
    assert.ok(html, f);
    assert.doesNotMatch(html, /to be completed|\[[a-z ]+–/i, `${f} has no placeholders`);
    for (const link of ['/about.html', '/contact.html', '/privacy.html', '/terms.html']) assert.ok(html.includes(`href="${link}"`), `${f} links ${link}`);
  }
  const privacy = PAGES.get('privacy.html');
  assert.match(privacy, /Third-party vendors, including Google, use cookies/);
  assert.match(privacy, /adssettings\.google\.com/);
  assert.match(PAGES.get('contact.html'), /\/api\/contact/);
});
