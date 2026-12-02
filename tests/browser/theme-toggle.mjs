// The top-bar theme button: a flip of what the player sees, pinned in
// localStorage, with the device still deciding while nothing is pinned.
//
//   python3 -m http.server 8000
//   node tests/browser/theme-toggle.mjs
//
// The logic (nextTheme / effectiveTheme) is covered in tests/logic/theme.mjs;
// this checks the wiring: that the attribute, the icon, the accessible name and
// the stored value move together, that a pinned pick is on <html> BEFORE main.js
// runs (no flash of the device's theme), and that the button does not push the
// top bar out of shape on a phone.
import { stubStats } from './board-helpers.mjs';

const PLAYWRIGHT = '/opt/node22/lib/node_modules/playwright/index.js';
const CHROMIUM = '/opt/pw-browsers/chromium';
const BASE = process.env.BASE_URL || 'http://localhost:8000';
const KEY = 'queens-clone-settings';

let failed = 0;
const check = (name, cond, extra = '') => {
  console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ` ${extra}` : ''}`);
  if (!cond) failed++;
};

const pw = (await import(PLAYWRIGHT)).default;
const browser = await pw.chromium.launch({ executablePath: CHROMIUM });

async function open({ scheme, storage = null, width = 390, locale = 'en-US', noModule = false }) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, locale, colorScheme: scheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  await stubStats(page);
  await page.route('**/rest/v1/rpc/**', (r) => r.fulfill({ status: 200, body: '[]' }));
  if (storage) {
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(storage)]);
  }
  if (noModule) await page.route('**/js/main.js', (r) => r.abort());
  await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
  if (!noModule) await page.waitForFunction(() => document.documentElement.hasAttribute('data-i18n-ready'));
  return { page, errors };
}

const state = (page) =>
  page.evaluate((k) => {
    const b = document.getElementById('toggle-theme');
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem(k) || '{}').theme ?? null; } catch (e) {}
    return {
      attr: document.documentElement.getAttribute('data-theme'),
      label: b.getAttribute('aria-label'),
      title: b.title,
      icon: b.querySelector('svg path')?.getAttribute('d')?.slice(0, 12) ?? '',
      bg: getComputedStyle(document.body).backgroundColor,
      stored,
    };
  }, KEY);
const luma = (rgb) => {
  const [r, g, b] = rgb.match(/\d+/g).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

// 1) Dark device, nothing pinned: dark, no attribute; tap pins light, tap again
//    returns to auto (the picture it lands on is what the device shows).
{
  const { page, errors } = await open({ scheme: 'dark' });
  let s = await state(page);
  check('[dark device] starts unpinned', s.attr === null && s.stored === null);
  check('[dark device] page is dark', luma(s.bg) < 80);
  check('[dark device] tooltip says Dark mode, press goes to light', s.title === 'Dark mode' && s.label === 'Switch to light mode');
  const moon = s.icon;

  await page.locator('#toggle-theme').click();
  s = await state(page);
  check('tap → light is pinned on <html>', s.attr === 'light');
  check('tap → stored as light', s.stored === 'light');
  check('tap → page is light', luma(s.bg) > 180);
  check('tap → icon and names flip', s.title === 'Light mode' && s.label === 'Switch to dark mode' && s.icon !== moon);

  await page.locator('#toggle-theme').click();
  s = await state(page);
  check('second tap → back to auto (attribute removed, stored auto)', s.attr === null && s.stored === 'auto');
  check('second tap → dark again', luma(s.bg) < 80 && s.title === 'Dark mode');
  check('no console/page errors', errors.length === 0, errors.join(' | '));
  await page.close();
}

// 2) Light device mirror: tap pins dark.
{
  const { page } = await open({ scheme: 'light' });
  await page.locator('#toggle-theme').click();
  const s = await state(page);
  check('[light device] tap → dark pinned and applied', s.attr === 'dark' && s.stored === 'dark' && luma(s.bg) < 80);
  await page.close();
}

// 3) A pin survives a reload and wins over the device.
{
  const { page } = await open({ scheme: 'light', storage: { theme: 'dark' } });
  const s = await state(page);
  check('stored dark on a light device → dark', s.attr === 'dark' && luma(s.bg) < 80 && s.title === 'Dark mode');
  await page.close();
}

// 4) Before first paint: with main.js blocked, a pinned pick is already there.
{
  const { page } = await open({ scheme: 'light', storage: { theme: 'dark' }, noModule: true });
  const attr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('pinned theme is on <html> without main.js (no flash)', attr === 'dark' && luma(bg) < 80);
  await page.close();
}
{
  const { page } = await open({ scheme: 'dark', storage: { theme: 'bogus' }, noModule: true });
  const attr = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  check('an unknown stored value pins nothing', attr === null);
  await page.close();
}

// 5) Unpinned, the icon follows the device when it changes.
{
  const { page } = await open({ scheme: 'light' });
  const before = (await state(page)).title;
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.getElementById('toggle-theme').title === 'Dark mode');
  const after = await state(page);
  check('device goes dark → icon follows', before === 'Light mode' && after.title === 'Dark mode');
  await page.close();
}

// 6) Localised: the names come from the pack, not the English baseline.
{
  const { page } = await open({ scheme: 'light', locale: 'de-DE' });
  const s = await state(page);
  check('German names', s.label === 'Zum dunklen Design wechseln' && s.title === 'Helles Design', `(${s.label} / ${s.title})`);
  await page.close();
}

// 7) The extra button must not break the top bar: five controls fit one row from
//    375 px up, nothing is clipped at 320, and the title is not covered.
for (const [width, oneRow] of [[320, false], [360, false], [375, true], [390, true], [414, true], [640, true]]) {
  const { page } = await open({ scheme: 'light', width, locale: 'de-DE' });
  const r = await page.evaluate(() => {
    const rect = (s) => document.querySelector(s).getBoundingClientRect();
    const ids = ['new-game', 'toggle-sound', 'toggle-theme', 'open-leaderboard', 'open-settings'];
    const boxes = ids.map((i) => rect('#' + i));
    const h1 = rect('.topbar h1');
    return {
      inside: boxes.every((b) => b.left >= 0 && b.right <= innerWidth),
      sameRow: boxes.every((b) => Math.abs(b.top - boxes[0].top) < 2),
      noOverlap: boxes.every((b, i) => i === 0 || b.left >= boxes[i - 1].right - 0.5),
      titleClear: boxes[0].top > h1.bottom - 1 || boxes[0].left >= h1.right - 1,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check(`[${width}px] buttons inside the viewport, no overlap, no sideways scroll`,
    r.inside && r.noOverlap && !r.overflow, JSON.stringify(r));
  check(`[${width}px] title not covered`, r.titleClear);
  if (oneRow) check(`[${width}px] one row`, r.sameRow);
  await page.close();
}

await browser.close();
console.log(failed ? `\ntheme-toggle: ${failed} FAILED` : '\ntheme-toggle: all passed');
process.exit(failed ? 1 : 0);
