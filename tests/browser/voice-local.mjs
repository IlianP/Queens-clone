// Browser test for the on-device switch in Voice Mode settings
// (js/main.js: handleVoiceInfo, the #voice-local sub-option). There is no
// microphone here, so a fake SpeechRecognition whose static available()/install()
// answer the way a Chrome with the German pack installed would stands in — what
// is checked is the WIRING: the switch is a sub-option, on by default, switched off it
// leaves recognition exactly as before, and on it reports through the voice
// panel what was actually activated (and survives a browser that offers nothing).
// Whether on-device recognition really HEARS better can only be judged by a
// person with a microphone — see the manual test steps in the PR.
//
// Prereq: static server on BASE_URL (default http://localhost:8000).
//   node tests/browser/voice-local.mjs
import { stubStats } from './board-helpers.mjs';
const PLAYWRIGHT = '/opt/node22/lib/node_modules/playwright/index.js';
const CHROMIUM = '/opt/pw-browsers/chromium';
const BASE = process.env.BASE_URL || 'http://localhost:8000';

const fake = (mode) => `
class FakeRecognition {
  constructor() {
    this.continuous = false; this.processLocally = false; this.phrases = [];
    this.onstart = null; this.onend = null; this._started = false;
    window.__rec = this;
  }
  start() { if (this._started) throw new Error('already started'); this._started = true; window.__starts = (window.__starts || 0) + 1; setTimeout(() => this.onstart && this.onstart(), 0); }
  stop() { if (!this._started) return; this._started = false; setTimeout(() => this.onend && this.onend(), 0); }
}
${mode === 'full' ? `
FakeRecognition.available = async () => 'available';
FakeRecognition.install = async () => true;
window.SpeechRecognitionPhrase = class { constructor(p, b) { this.phrase = p; this.boost = b; } };
` : `
// This Chromium ships SpeechRecognitionPhrase itself; "plain" must not have it.
delete window.SpeechRecognitionPhrase;
`}
window.SpeechRecognition = FakeRecognition;
delete window.webkitSpeechRecognition;
try { delete window.speechSynthesis; } catch (e) { window.speechSynthesis = undefined; }
`;

let failed = 0;
const check = (name, ok) => {
  console.log((ok ? '  ok   ' : '  FAIL ') + name);
  if (!ok) failed++;
};

const pw = (await import(PLAYWRIGHT)).default;
const browser = await pw.chromium.launch({ executablePath: CHROMIUM });

async function session(mode, preset) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'de-DE' });
  await stubStats(page);
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.addInitScript(fake(mode));
  if (preset) {
    await page.addInitScript((p) => localStorage.setItem('queens-clone-settings', JSON.stringify(p)), preset);
  }
  await page.goto(BASE + '/index.html');
  await page.waitForSelector('.cell');
  await page.waitForFunction(() => document.querySelector('.cell')?.dataset.state !== undefined);
  return { page, errors };
}
const status = (page) => page.$eval('#voice-status', (e) => e.textContent);

try {
  // --- A browser that offers everything. ---
  {
    console.log('\nfull API');
    const { page, errors } = await session('full');
    await page.click('#open-settings');
    await page.waitForSelector('#settings-overlay:not([hidden])');
    check('sub-option hidden before Voice Mode', !(await page.isVisible('#voice-local-field')));
    await page.check('#voice-mode');
    check('sub-option shown with Voice Mode', await page.isVisible('#voice-local-field'));
    check('it is ON by default', await page.isChecked('#voice-local'));
    await page.click('#settings-close');

    // Default (on): the first start sets up on-device recognition and says so.
    await page.click('#voice-listen');
    await page.waitForFunction(() => /Erkennung/.test(document.getElementById('voice-status').textContent));
    const s = await status(page);
    console.log('    status:', JSON.stringify(s));
    check('default: the panel says it is local', /lokal \(auf dem Gerät\)/.test(s));
    check('default: …and how many hints are active', /\d+ Hilfswörter/.test(s));
    check('default: the engine really got processLocally', await page.evaluate(() => window.__rec.processLocally === true));
    check('default: …and the phrase hints', await page.evaluate(() => window.__rec.phrases.length > 5 && window.__rec.phrases.some((p) => p.phrase === 'Dame')));
    await page.waitForFunction(() => document.getElementById('voice-listen').classList.contains('listening'));
    check('default: listening started afterwards', true);
    await page.click('#voice-listen'); // stop

    // Switched off: a fresh recogniser, recognition exactly as before.
    await page.click('#open-settings');
    await page.waitForSelector('#settings-overlay:not([hidden])');
    await page.uncheck('#voice-local');
    check('switching it off persists', await page.evaluate(() => JSON.parse(localStorage.getItem('queens-clone-settings')).voiceLocal === false));
    await page.click('#settings-close');
    await page.evaluate(() => { window.__rec = null; });
    await page.click('#voice-listen');
    await page.waitForFunction(() => document.getElementById('voice-listen').classList.contains('listening'));
    check('off: no set-up reported', !/Erkennung/.test(await status(page)));
    check('off: processLocally untouched', await page.evaluate(() => window.__rec.processLocally === false));
    check('off: no phrases handed over', await page.evaluate(() => window.__rec.phrases.length === 0));
    check('no console errors', errors.length === 0);
    await page.close();
  }

  // --- A browser that offers nothing: the switch must be harmless. ---
  {
    console.log('\nplain API (no on-device, no phrases)');
    const { page, errors } = await session('plain', { voice: true, voiceLocal: true });
    await page.click('#voice-listen');
    await page.waitForFunction(() => /Erkennung/.test(document.getElementById('voice-status').textContent));
    const s = await status(page);
    console.log('    status:', JSON.stringify(s));
    check('says it fell back to the server', /Server/.test(s) && /nicht unterstützt/.test(s));
    check('says there are no hints', /keine Hilfswörter/.test(s));
    await page.waitForFunction(() => document.getElementById('voice-listen').classList.contains('listening'));
    check('listening works regardless', true);
    check('no console errors', errors.length === 0);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(failed === 0 ? '\nvoice-local (browser): all passed' : `\nvoice-local (browser): ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
