// Browser test for the win card's vertical layout (css/styles.css: .win-card).
//
// The bug this guards (seen once, on a 1920x1200 desktop, never reproduced by
// hand): the green status line under the name field —
// "Global eingetragen 🌐 Keine neue Bestzeit – deine beste hält Platz 1 von 1
// Spieler." — lost its second line behind the "Neues Spiel" button.
//
// Cause: `.win-card` is a flex column with a height cap. Once the content
// outgrows the cap, every flex item that is ALLOWED to shrink does so, in
// proportion to its size — not only the score list the card relies on. The
// status line was allowed to because it carries an explicit `min-height: 1.1em`
// (an explicit min-height replaces the `auto` that would stop an item at its
// content), so a two-line sentence was squeezed into a one-line box and its
// overflow painted underneath the next sibling. It needs three things at once —
// a card at its cap, a long list, and a sentence that wraps — which is why it
// showed up once and then not again.
//
// What it verifies, at the reported desktop size and at four phone sizes:
//   1. Precondition: the status sentence really wraps (else nothing is tested).
//   2. No part of the card other than the list is shorter than its own content
//      — i.e. nothing is squeezed.
//   3. No two consecutive parts overlap.
//   4. The list keeps its 96px floor, and the card stays inside the viewport.
//
// 320x568 covers a second, older defect of the same family: there the wrapper
// around tabs + list collapsed to 0px and its content spilled over the name
// field (the "Global" tab ended up under the submit button).
//
// SAFETY: every Supabase RPC is answered locally via page.route, so this test
// never writes to (or reads from) the real leaderboard.
//
// Prereqs: static server on BASE_URL (default http://localhost:8000) and the
// environment's Playwright/Chromium. Run with:
//
//   python3 -m http.server 8000 &
//   node tests/browser/win-card-layout.mjs

import { stubStats } from './board-helpers.mjs';
const PLAYWRIGHT = '/opt/node22/lib/node_modules/playwright/index.js';
const CHROMIUM = '/opt/pw-browsers/chromium';
const BASE_URL = process.env.BASE_URL || 'http://localhost:8000';

let failed = false;
const check = (msg, ok) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failed = true;
};

// 1916x908 is the report (1920x1200 screen minus browser chrome). 820 pushes the
// same card further past its cap; the rest are the phone sizes the app supports.
const VIEWPORTS = [
  { width: 1916, height: 908 },
  { width: 1916, height: 820 },
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
];

const pw = (await import(PLAYWRIGHT)).default;
const browser = await pw.chromium.launch({ executablePath: CHROMIUM });

async function scenario(viewport) {
  // Pinned to German: the sentence under test is the German one.
  const page = await browser.newPage({ viewport, locale: 'de-DE' });
  await stubStats(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  await page.addInitScript(() => {
    localStorage.setItem(
      'queens-clone-settings',
      JSON.stringify({
        size: 5,
        difficulty: 'easy',
        quickMode: true,
        introAnimation: false,
        nickname: 'IlianP',
      })
    );
    localStorage.removeItem('queens-clone-highscores');
    localStorage.removeItem('queens-clone-solves');
  });

  // A long global list, so the list is the item with room to give.
  const rows = Array.from({ length: 30 }, (_, i) => ({
    name: 'IlianP',
    seconds: 17 + i,
    hints: 0,
    mistakes: 0,
    score: 17 + i,
    created_at: new Date(Date.now() - (30 + i * 10) * 86400000).toISOString(),
  }));
  const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/rest/v1/rpc/submit_score', (r) => r.fulfill(json([{ rank: 20, total: 40 }])));
  // "Not your best": the longest sentence the status line ever prints.
  await page.route('**/rest/v1/rpc/player_rank', (r) =>
    r.fulfill(json([{ rank: 1, total: 1, is_best: false }]))
  );
  await page.route('**/rest/v1/rpc/top_scores', (r) => r.fulfill(json(rows)));
  await page.route('**/rest/v1/rpc/score_counts', (r) => r.fulfill(json([{ total: 30, recent: 0 }])));

  await page.goto(BASE_URL + '/index.html');
  await page.waitForSelector('.cell', { timeout: 15000 });
  await page.waitForFunction(() => document.querySelector('.cell')?.dataset.state !== undefined, {
    timeout: 15000,
  });

  // Solve by applying hints (the same way win-feedback.mjs does).
  for (let i = 0; i < 400; i++) {
    if (await page.evaluate(() => !document.getElementById('win-overlay').hidden)) break;
    await page.click('#hint');
    if (await page.evaluate(() => document.getElementById('hint-apply').hidden)) {
      await page.click('#hint-close');
      break;
    }
    await page.click('#hint-apply');
    await page.waitForTimeout(15);
  }
  if (await page.evaluate(() => document.getElementById('win-overlay').hidden)) {
    throw new Error('could not reach a win via hints' + (errors.length ? ': ' + errors.join(' | ') : ''));
  }

  // DOM clicks, not pointer clicks: with the overlap this test exists to catch, a
  // pointer click on a covered button times out instead of reporting a failure.
  await page.evaluate(() => document.getElementById('win-tab-global').click());
  await page.waitForFunction(() => document.querySelectorAll('#win-scores .score-row').length > 0, {
    timeout: 15000,
  });
  await page.evaluate(() => document.getElementById('win-submit').click());
  await page.waitForFunction(() => /Spieler/.test(document.getElementById('win-submit-status').textContent), {
    timeout: 15000,
  });
  await page.waitForTimeout(300); // let the card's rise animation settle

  const m = await page.evaluate(() => {
    const card = document.getElementById('win-overlay');
    const cr = card.getBoundingClientRect();
    const status = document.getElementById('win-submit-status');
    const cs = getComputedStyle(status);
    const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2;
    // The card's flex items in visual order. `.score-panel` is `display:
    // contents` (it has no box), so its tabs and list are the items.
    const items = [];
    for (const el of card.children) {
      if (getComputedStyle(el).display === 'contents') items.push(...el.children);
      else items.push(el);
    }
    const kids = items
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.id || el.className.split(' ')[0],
          top: r.top,
          bottom: r.bottom,
          height: r.height,
          content: el.scrollHeight,
          isList: el.classList.contains('score-list'),
        };
      });
    return {
      lines: Math.round(status.scrollHeight / lineH),
      listHeight: document.getElementById('win-scores').getBoundingClientRect().height,
      card: { top: cr.top, bottom: cr.bottom },
      cap: cs && getComputedStyle(card).maxHeight,
      vh: innerHeight,
      kids,
    };
  });

  await page.close();
  return { m, errors };
}

try {
  for (const vp of VIEWPORTS) {
    console.log(`\n${vp.width}x${vp.height}`);
    const { m, errors } = await scenario(vp);
    check(`the status sentence wraps (${m.lines} lines) — otherwise this checks nothing`, m.lines >= 2);

    // Anything but the list must be at least as tall as what it holds. A box
    // shorter than its content is exactly the squeezed status line.
    const squeezed = m.kids.filter((k) => !k.isList && k.height < k.content - 1);
    check(
      'no fixed part of the card is squeezed below its content' +
        (squeezed.length
          ? ` — ${squeezed.map((k) => `${k.id}: ${k.height.toFixed(1)} < ${k.content}`).join(', ')}`
          : ''),
      squeezed.length === 0
    );

    const overlaps = [];
    for (let i = 1; i < m.kids.length; i++) {
      if (m.kids[i - 1].bottom > m.kids[i].top + 0.5) {
        overlaps.push(`${m.kids[i - 1].id} / ${m.kids[i].id}`);
      }
    }
    check('no two parts of the card overlap' + (overlaps.length ? ` — ${overlaps.join(', ')}` : ''), overlaps.length === 0);

    // The list is the one part that gives way, but never below its floor
    // (`.win-card .score-list { min-height: 96px }`); past that the card scrolls.
    // At 320x568 the wrapper around it used to collapse to 0px instead, and the
    // tabs and list painted over the name field.
    check(
      `the list keeps at least its 96px floor (${m.listHeight.toFixed(0)}px)`,
      m.listHeight >= 95.5
    );

    check(
      `the card stays on screen (${Math.round(m.card.top)}–${Math.round(m.card.bottom)} of ${m.vh}, cap ${m.cap})`,
      m.card.top >= 0 && m.card.bottom <= m.vh + 1
    );
    check('no page errors', errors.length === 0);
  }
} finally {
  await browser.close();
}

console.log(failed ? '\nFAILED' : '\nall ok');
process.exit(failed ? 1 : 0);
