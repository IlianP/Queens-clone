// Pure-logic checks for the experimental `local` set-up in createVoiceController()
// (js/voice.js): on-device recognition + biasing phrases. No browser — a fake
// `window` with a scripted SpeechRecognition stands in, so every branch a real
// browser might take (available / needs a download / unavailable / throws / not
// implemented at all) is exercised here, where the real thing can't be.
//   node tests/logic/voice-local.mjs
import { createVoiceController, VOICE_PHRASES } from '../../js/voice.js';

let failed = 0;
function check(name, cond) {
  console.log((cond ? '  ok   ' : '  FAIL ') + name);
  if (!cond) failed++;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

// Build a fake browser. `cfg`: availability answers (a string, or an array of
// successive answers), `noStatics` (no available/install), `noPhrases`,
// `availableThrows`, `installLog`.
function fakeBrowser(cfg = {}) {
  const log = { starts: 0, available: [], installs: 0, badStarts: 0 };
  const answers = Array.isArray(cfg.availability) ? [...cfg.availability] : [cfg.availability ?? 'available'];
  class Rec {
    constructor() {
      log.rec = this;
      this.processLocally = false; // present on the prototype chain → `in` is true
      if (!cfg.noPhrases) this.phrases = [];
    }
    start() {
      log.starts++;
      // Chromium's ONLINE recogniser rejects a context that carries phrase hints
      // (`phrases-not-supported`). A start like that is a dead microphone.
      if (!this.processLocally && this.phrases && this.phrases.length > 0) log.badStarts++;
    }
    stop() {}
  }
  if (cfg.noProcessLocally) delete Rec.prototype.processLocally;
  if (!cfg.noStatics) {
    Rec.available = async (opt) => {
      log.available.push(opt);
      if (cfg.availableThrows) throw new Error('boom');
      return answers.length > 1 ? answers.shift() : answers[0];
    };
    Rec.install = () => {
      log.installs++;
      return cfg.installHangs ? new Promise(() => {}) : Promise.resolve(true);
    };
  }
  class Phrase {
    constructor(phrase, boost) {
      this.phrase = phrase;
      this.boost = boost;
    }
  }
  globalThis.window = { SpeechRecognition: Rec, SpeechRecognitionPhrase: cfg.noPhrases ? undefined : Phrase };
  return log;
}
// --- The phrase list itself. ---
check('phrases: every boost is inside 0..10', VOICE_PHRASES.every(([, b]) => b >= 0 && b <= 10));
check('phrases: no empty phrase, no duplicates', new Set(VOICE_PHRASES.map(([p]) => p)).size === VOICE_PHRASES.length && VOICE_PHRASES.every(([p]) => p.trim()));
check('phrases: "Dame" is the strongest hint', Math.max(...VOICE_PHRASES.map(([, b]) => b)) === VOICE_PHRASES.find(([p]) => p === 'Dame')[1]);

// --- local off (the default): nothing new happens, start is immediate. ---
{
  const log = fakeBrowser();
  const infos = [];
  const c = createVoiceController({ onInfo: (i) => infos.push(i) });
  check('off: start() returns true', c.start() === true);
  check('off: the engine started synchronously', log.starts === 1);
  check('off: available() was never asked', log.available.length === 0);
  await tick();
  check('off: no onInfo report', infos.length === 0);
}

// --- local on, everything available. ---
{
  const log = fakeBrowser({ availability: 'available' });
  const infos = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i) });
  c.start();
  check('on: the engine does NOT start before the set-up finished', log.starts === 0);
  await tick();
  await tick();
  check('on: asked for German on-device', log.available[0] && log.available[0].langs[0] === 'de-DE' && log.available[0].processLocally === true);
  check('on: started once the set-up settled', log.starts === 1);
  check('on: reports local + phrases', infos.length === 1 && infos[0].local === true && infos[0].phrases === VOICE_PHRASES.length && infos[0].stage === 'ready');
  check('on: no install needed when already available', log.installs === 0);
}

// --- needs a download: install, ask again, then use it. ---
{
  const log = fakeBrowser({ availability: ['downloadable', 'available'] });
  const infos = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i) });
  c.start();
  for (let i = 0; i < 5; i++) await tick();
  check('download: install() was called once', log.installs === 1);
  check('download: an "installing" report came first', infos[0] && infos[0].stage === 'installing' && infos[0].availability === 'downloadable');
  check('download: then local is active', infos[1] && infos[1].local === true);
  check('download: and listening started', log.starts === 1);
}

// --- unavailable / still downloading after install: fall back, still start. ---
{
  const log = fakeBrowser({ availability: 'unavailable' });
  const infos = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i) });
  c.start();
  for (let i = 0; i < 3; i++) await tick();
  check('unavailable: not local, says why', infos[0].local === false && infos[0].availability === 'unavailable');
  check('unavailable: NO phrase hints in online mode (the online recogniser rejects them)', infos[0].phrases === 0 && log.rec.phrases.length === 0);
  check('unavailable: listening still starts, and never with hints in online mode', log.starts === 1 && log.badStarts === 0);
}

// --- available() throws: caught, noted, listening still starts. ---
{
  const log = fakeBrowser({ availableThrows: true });
  const infos = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i) });
  c.start();
  for (let i = 0; i < 3; i++) await tick();
  check('throws: not local, error noted', infos[0].local === false && /boom/.test(infos[0].note));
  check('throws: listening still starts', log.starts === 1);
}

// --- a browser with neither static: plain recognition, phrases may still apply. ---
{
  const log = fakeBrowser({ noStatics: true });
  const infos = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i) });
  c.start();
  for (let i = 0; i < 3; i++) await tick();
  check('no statics: not local, "nicht unterstützt"', infos[0].local === false && infos[0].availability === 'nicht unterstützt');
  check('no statics: listening starts', log.starts === 1);
}
{
  const log = fakeBrowser({ noPhrases: true });
  const infos = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i) });
  c.start();
  for (let i = 0; i < 3; i++) await tick();
  check('no phrases API: phrases = 0, local still works', infos[0].phrases === 0 && infos[0].local === true && log.starts === 1);
}

// --- stop() before the set-up settles: never starts afterwards. ---
{
  const log = fakeBrowser({ availability: 'available' });
  const c = createVoiceController({ local: true });
  c.start();
  c.stop();
  for (let i = 0; i < 4; i++) await tick();
  check('stop during set-up: the engine never starts', log.starts === 0);
}

// --- the set-up runs once, not on every start. ---
{
  const log = fakeBrowser({ availability: 'available' });
  const infos = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i) });
  c.start();
  for (let i = 0; i < 3; i++) await tick();
  c.stop();
  c.start();
  check('second start is immediate and does not re-run the set-up', log.starts === 2 && log.available.length === 1 && infos.length === 1);
}

// --- the set-up can be cancelled by a second click, and a second start does not queue twice. ---
{
  const log = fakeBrowser({ availability: 'available' });
  const c = createVoiceController({ local: true });
  check('isActive: false before any start', c.isActive() === false);
  c.start();
  check('isActive: true during the set-up, before the engine runs', c.isActive() === true && c.isListening() === false);
  c.start(); // a second click while still preparing
  c.stop(); // the click that should cancel
  check('isActive: false after stop()', c.isActive() === false);
  for (let i = 0; i < 4; i++) await tick();
  check('cancelled during set-up: the engine never starts', log.starts === 0);
}
{
  const log = fakeBrowser({ availability: 'available' });
  const c = createVoiceController({ local: true });
  c.start();
  c.start();
  for (let i = 0; i < 4; i++) await tick();
  check('two starts during the set-up begin the engine once', log.starts === 1);
}

// --- a download that never finishes must not keep the microphone from starting. ---
{
  const log = fakeBrowser({ availability: 'downloadable', installHangs: true });
  const infos = [];
  const c = createVoiceController({ local: true, installTimeoutMs: 30, onInfo: (i) => infos.push(i) });
  c.start();
  await new Promise((r) => setTimeout(r, 120));
  check('slow download: listening starts after the timeout', log.starts === 1);
  const ready = infos.find((i) => i.stage === 'ready');
  check('slow download: online recogniser, with a note saying why', ready && ready.local === false && /Download/.test(ready.note));
}

// --- on-device recognition that fails before hearing anything falls back ONCE. ---
{
  const log = fakeBrowser({ availability: 'available' });
  const infos = [];
  const errors = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i), onError: (k) => errors.push(k) });
  c.start();
  for (let i = 0; i < 4; i++) await tick();
  check('fallback: local is on to begin with', log.rec.processLocally === true && log.starts === 1);
  log.rec.onerror({ error: 'language-not-supported' });
  check('fallback: processLocally is switched off', log.rec.processLocally === false);
  check('fallback: the phrase hints are cleared too (online would reject them)', log.rec.phrases.length === 0);
  check('fallback: the error is NOT reported as a dead microphone', errors.length === 0);
  check('fallback: a "fallback" report is sent', infos.some((i) => i.stage === 'fallback' && i.availability === 'language-not-supported'));
  log.rec.onend(); // the controller's own restart
  check('fallback: listening restarts through the online recogniser — without hints', log.starts === 2 && log.rec.processLocally === false && log.badStarts === 0);
  log.rec.onerror({ error: 'language-not-supported' });
  check('fallback: only once — a second error is reported normally', errors.length === 1 && errors[0] === 'language-not-supported');
}
{
  // An engine that answers phrases-not-supported (any route): hints dropped once, mic carries on.
  const log = fakeBrowser({ availability: 'available' });
  const infos = [];
  const errors = [];
  const c = createVoiceController({ local: true, onInfo: (i) => infos.push(i), onError: (k) => errors.push(k) });
  c.start();
  for (let i = 0; i < 4; i++) await tick();
  log.rec.onerror({ error: 'phrases-not-supported' });
  check('phrases-not-supported: hints dropped, not reported as an error', log.rec.phrases.length === 0 && errors.length === 0);
  log.rec.onend();
  check('phrases-not-supported: restarts in plain online mode', log.starts === 2 && log.badStarts === 0);
  log.rec.onerror({ error: 'phrases-not-supported' });
  check('phrases-not-supported: only once', errors.length === 1);
}
{
  // After something was heard, an error is not a set-up failure.
  const log = fakeBrowser({ availability: 'available' });
  const errors = [];
  const c = createVoiceController({ local: true, onFinal: () => {}, onError: (k) => errors.push(k) });
  c.start();
  for (let i = 0; i < 4; i++) await tick();
  log.rec.onresult({ resultIndex: 0, results: { length: 1, 0: Object.assign([{ transcript: 'dame c4' }], { isFinal: true }) } });
  log.rec.onerror({ error: 'service-not-allowed' });
  check('after a result: the error is surfaced, no silent fallback', errors.length === 1 && log.rec.processLocally === true);
}
{
  // Not in local mode at all: errors always go straight through.
  const log = fakeBrowser();
  const errors = [];
  const c = createVoiceController({ onError: (k) => errors.push(k) });
  c.start();
  log.rec.onerror({ error: 'language-not-supported' });
  check('local off: errors are untouched', errors.length === 1);
}

delete globalThis.window;
console.log(failed === 0 ? '\nvoice-local: all passed' : `\nvoice-local: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
