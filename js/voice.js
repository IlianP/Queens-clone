// voice.js
// Voice Mode: steer the whole game by speaking. Two clearly separated halves so
// the logic half stays testable without a browser (mirrors how audio.js is an
// audio-only layer and leaderboard.js a network-only one):
//
//   1. parseVoiceCommand(transcript, N) — a PURE function. No DOM, no browser
//      globals, no Web Speech API. Turns a German transcript into a structured
//      command. Node can import and unit-test it directly (see
//      tests/logic/voice-parse.mjs).
//   2. createVoiceController(...) — a thin wrapper around the Web Speech API
//      (SpeechRecognition). It only touches `window` inside its own functions,
//      so importing this module in Node never crashes; voiceSupported() below is
//      the feature gate.
//
// Grid notation is chess-like: a COLUMN letter (A across the top, left→right)
// plus a ROW number (1 at the top, top→bottom). "C4" = column C, row 4. Short,
// unambiguous utterances that map straight onto the data model (region[r][c]):
// letter → column c, number → row r. The German spelling alphabet ("Cäsar für
// C") and spoken number words are accepted too, since single spoken letters are
// notoriously mis-recognised.
//
// Bundle constraints (this file is concatenated into the classic-script Artifact
// bundle): no `import.meta`, and no top-level name collisions with other modules
// — hence the VOICE_/voice-prefixed top-level names.

export const VOICE_LANG = 'de-DE';

// Highest board size we can address: columns A..N cover 14, matching MAX_SIZE in
// js/settings.js. Keep the two in step — a size the grammar can't name is a size
// Voice Mode silently can't play, and nothing else would notice.
export const VOICE_MAX_SIZE = 14;

// Column A=0 .. N=13. Includes the German spelling alphabet, the NATO alphabet
// (people reach for it), and the bare letter as a browser might transcribe it.
const VOICE_COL_WORDS = {
  a: 0, anton: 0, alfa: 0, alpha: 0,
  b: 1, be: 1, berta: 1, bertha: 1, bravo: 1,
  c: 2, ce: 2, zeh: 2, zäh: 2, 'cäsar': 2, caesar: 2, cesar: 2, charlie: 2,
  d: 3, de: 3, dora: 3, delta: 3,
  e: 4, emil: 4, echo: 4,
  f: 5, ef: 5, friedrich: 5, foxtrott: 5, foxtrot: 5,
  g: 6, ge: 6, gustav: 6, golf: 6,
  h: 7, ha: 7, heinrich: 7, hotel: 7,
  i: 8, ida: 8, india: 8,
  j: 9, jot: 9, jott: 9, julius: 9, juliett: 9,
  k: 10, ka: 10, kaufmann: 10, konrad: 10, kilo: 10,
  l: 11, el: 11, ludwig: 11, lima: 11,
  // M and N only reach a board that actually has 13/14 columns — voiceCol drops
  // an out-of-range letter, which is what keeps the bare "n" (a recogniser's
  // rendering of the clipped article "'n") harmless on every smaller board.
  m: 12, em: 12, martha: 12, mike: 12,
  n: 13, en: 13, nordpol: 13, november: 13,
};

// Spoken number words 1..14 (plus common variants a recogniser emits).
const VOICE_NUM_WORDS = {
  eins: 1, ein: 1, eine: 1,
  zwei: 2, zwo: 2,
  drei: 3,
  vier: 4,
  'fünf': 5, fuenf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
  elf: 11,
  'zwölf': 12, zwoelf: 12,
  dreizehn: 13,
  vierzehn: 14,
};

// Unit words for whole-line/region fills. Regions are named by COLOUR (the game
// shuffles colours per puzzle, so the pure parser can't know which colour is
// which region — it emits a canonical colour key and main.js resolves it).
const VOICE_COLUMN_WORDS = new Set(['spalte', 'spalten']);
const VOICE_ROW_WORDS = new Set(['zeile', 'zeilen', 'reihe', 'reihen']);
const VOICE_REGION_WORDS = new Set(['farbe', 'farben', 'region', 'regionen']);
// Exclusion markers: everything after one is the "except" set. "außer" is
// frequently mis-transcribed as the ordinary preposition "aus der"/"aus
// dem"/"aus den", and "bis auf" is a natural spoken alternative — both are
// accepted as two-word markers alongside the single-word ones.
const VOICE_EXCLUDE_WORDS = new Set(['außer', 'ausser', 'ohne', 'ausgenommen', 'exkl', 'exklusive']);
const VOICE_EXCLUDE_PHRASES = [['aus', 'der'], ['aus', 'dem'], ['aus', 'den'], ['bis', 'auf']];

// Find the first exclusion marker in `tokens` — a single VOICE_EXCLUDE_WORDS
// token or a VOICE_EXCLUDE_PHRASES sequence. Returns { at, len } or null.
function voiceFindExclude(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    if (VOICE_EXCLUDE_WORDS.has(tokens[i])) return { at: i, len: 1 };
    for (const phrase of VOICE_EXCLUDE_PHRASES) {
      if (phrase.every((w, j) => tokens[i + j] === w)) return { at: i, len: phrase.length };
    }
  }
  return null;
}

// Spoken colour → canonical key (main.js maps the key to a palette colour).
const VOICE_COLOR_WORDS = {
  rot: 'red', hellrot: 'red',
  orange: 'orange',
  gelb: 'yellow',
  'hellgrün': 'lime', hellgruen: 'lime', limette: 'lime', limone: 'lime',
  'grün': 'green', gruen: 'green',
  'türkis': 'teal', tuerkis: 'teal', cyan: 'teal', mint: 'teal',
  hellblau: 'lightblue',
  blau: 'blue', dunkelblau: 'blue',
  lila: 'purple', violett: 'purple', purpur: 'purple', purple: 'purple',
  rosa: 'pink', pink: 'pink', magenta: 'pink',
  braun: 'brown', brown: 'brown',
  grau: 'gray', grey: 'gray', gray: 'gray',
};
function voiceColorKey(tok) {
  return Object.prototype.hasOwnProperty.call(VOICE_COLOR_WORDS, tok) ? VOICE_COLOR_WORDS[tok] : null;
}

// Column index (0-based) → its letter. A, B, C, …
export function colLetter(c) {
  return String.fromCharCode(65 + c);
}

// Cell (r,c) → its spoken/printed coordinate, e.g. (3,2) → "C4".
export function coordLabel(r, c) {
  return colLetter(c) + (r + 1);
}

// A full stop the recogniser wrote FOR the spoken word "Punkt". It came back
// from play: "Punkt F7 G7" arrived as ".f7g7", the punctuation strip below
// turned that into a bare "f7 g7", and with queen-first cycling both cells got
// queens instead of dots. Punctuation in a transcript sits at the END of a word
// ("F7.") or of the utterance, never at the very start or glued to the FRONT of
// a word — so exactly those two places are read as "punkt": a stop (or a
// bullet-like "·"/"•") opening the transcript, and one standing after a space
// directly in front of a letter or digit (" .f7"). A trailing "C4." stays plain
// punctuation: some recognisers add it on their own, and reading it as "Punkt"
// would quietly turn every bare coordinate into a dot. "1.5" is untouched (no
// space before the stop).
function voiceSpokenDots(text) {
  return text.replace(/^\s*[.·•]+(?=\s*[a-zäöü\d])/i, ' punkt ').replace(/(\s)[.·•]+(?=[a-zäöü\d])/gi, '$1punkt ');
}

// Lower-case, strip punctuation, collapse whitespace → a token array.
function voiceNormalize(text) {
  return voiceSpokenDots(String(text == null ? '' : text))
    .toLowerCase()
    .replace(/[.,!?;:_/\\&-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Map a single token to a column index, or null. Only accepts columns that fit
// on an N×N board, so an out-of-range letter is ignored rather than misfired.
function voiceCol(token, N) {
  if (!Object.prototype.hasOwnProperty.call(VOICE_COL_WORDS, token)) return null;
  const c = VOICE_COL_WORDS[token];
  return c < N ? c : null;
}

// Map a single token to a row number (1..N), or null.
function voiceNum(token, N) {
  let n = null;
  if (/^\d+$/.test(token)) n = parseInt(token, 10);
  else if (Object.prototype.hasOwnProperty.call(VOICE_NUM_WORDS, token)) n = VOICE_NUM_WORDS[token];
  if (n == null) return null;
  return n >= 1 && n <= N ? n : null;
}

// A recogniser sometimes glues a whole run of coordinates into ONE token:
// "Damen e1c2a3b5 D4" came back from play for five spoken coordinates, and the
// old pattern (exactly one letter-run plus one digit-run per token) understood
// none of the glued part — only "D4" was placed. Split a token that mixes
// letters and digits into its alternating runs ("e1c2a3b5" → e,1,c,2,a,3,b,5);
// anything else comes back whole. Pairing stays the caller's job: it already
// pairs a column with a number greedily, in either order, so "4c" works too.
function voiceSplitGlued(tok) {
  if (/^[a-zäöü\d]+$/.test(tok) && /\d/.test(tok) && /[a-zäöü]/.test(tok)) {
    return tok.match(/[a-zäöü]+|\d+/g);
  }
  return [tok];
}

// Scan the tokens for EVERY valid coordinate, in order, so one utterance can
// address several cells ("A2 B2 C3"). Columns and numbers may come in either
// order (chess says "C4" but speech is unpredictable); a glued token like "c4"
// or "4c" is split so it still resolves. Returns an array of { row, col }.
function voiceFindAllCoords(tokens, N) {
  // Flatten tokens into typed items: a column index or a row number. Anything
  // else (filler words like "auf"/"und") is dropped.
  const items = [];
  const classify = (tok) => {
    const c = voiceCol(tok, N);
    if (c !== null) {
      items.push({ t: 'col', v: c });
      return;
    }
    const n = voiceNum(tok, N);
    if (n !== null) items.push({ t: 'num', v: n });
  };
  for (const tok of tokens) {
    for (const part of voiceSplitGlued(tok)) classify(part);
  }
  // Greedily pair a column with a number (either order) into a coordinate.
  const coords = [];
  let pendCol = null;
  let pendNum = null;
  for (const it of items) {
    if (it.t === 'col') pendCol = it.v;
    else pendNum = it.v;
    if (pendCol !== null && pendNum !== null) {
      coords.push({ row: pendNum - 1, col: pendCol });
      pendCol = null;
      pendNum = null;
    }
  }
  return coords;
}

// Kölner Phonetik: a German phonetic code, so words that SOUND alike get the
// same string whatever the spelling ("Dame" / "Dahme" / "Damme" → "26"). The
// standard algorithm: letters → digits (context-dependent for C, D/T, P, X),
// collapse adjacent duplicates, then drop the zeros (vowels) except a leading
// one. Pure, no dependencies; exported so the tests can pin it to published
// reference values.
export function colognePhonetic(word) {
  const s = String(word == null ? '' : word)
    .toLowerCase()
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ß/g, 's')
    .replace(/[^a-z]/g, '');
  // `includes('')` is true, so an absent neighbour must be ruled out explicitly.
  const isIn = (set, ch) => ch !== '' && set.includes(ch);
  let codes = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const prev = i > 0 ? s[i - 1] : '';
    const next = i + 1 < s.length ? s[i + 1] : '';
    let code;
    if ('aeijouy'.includes(ch)) code = '0';
    else if (ch === 'h') code = ''; // no sound of its own
    else if (ch === 'b') code = '1';
    else if (ch === 'p') code = next === 'h' ? '3' : '1';
    else if (ch === 'd' || ch === 't') code = isIn('csz', next) ? '8' : '2';
    else if ('fvw'.includes(ch)) code = '3';
    else if ('gkq'.includes(ch)) code = '4';
    else if (ch === 'x') code = isIn('ckq', prev) ? '8' : '48';
    else if (ch === 'l') code = '5';
    else if (ch === 'm' || ch === 'n') code = '6';
    else if (ch === 'r') code = '7';
    else if (ch === 's' || ch === 'z') code = '8';
    else if (ch === 'c') {
      if (i === 0) code = isIn('ahkloqrux', next) ? '4' : '8';
      else if (isIn('sz', prev)) code = '8';
      else code = isIn('ahkoqux', next) ? '4' : '8';
    } else code = '';
    codes += code;
  }
  let out = '';
  for (let i = 0; i < codes.length; i++) {
    if (i > 0 && codes[i] === codes[i - 1]) continue;
    out += codes[i];
  }
  return out ? out[0] + out.slice(1).replace(/0/g, '') : '';
}

// Does a token sound like "Dame(n)"? Catches the spellings nobody has listed
// yet — "Dahme", "Damme", "Tame", "Thema", "Daumen" — so the verb list doesn't
// have to be extended one field report at a time. Deliberately narrow, because
// a wrong YES silently turns a dot into a queen: it must start with d/t, contain
// the m, end like the word does (-e / -a / -en), be 4–8 letters, and code to
// exactly "26" (Dame) or "266" (Damen). That keeps out the short function words
// ("dem", "dann", "den") and the exclusion phrase "aus dem", and "dumm"/"damm".
export function voiceIsQueenSoundalike(tok) {
  const t = String(tok == null ? '' : tok);
  if (t.length < 4 || t.length > 8) return false;
  if (!/^[dt]/.test(t) || !t.includes('m') || !/(?:e|a|en)$/.test(t)) return false;
  const code = colognePhonetic(t);
  return code === '26' || code === '266';
}

// Which cell action a coordinate utterance carries. Default 'toggle' cycles the
// cell exactly like a tap (empty → dot → queen → empty). Specific mark/clear
// verbs are checked before the generic "setzen" so "Punkte auf …" marks rather
// than placing queens. "damit" is accepted alongside "dame"/"damen": recognisers
// frequently mishear the short, stressed "Dame" as the everyday word "damit"
// (see e.g. "damit C4 B1 D6" instead of "Dame(n) C4 B1 D6" in the field), and
// likewise as "deine" ("C4 deine" for "C4 Dame", reported from play). "deine"
// never carries another meaning in this grammar, so accepting it costs nothing.
// "Dahme(n)" is the same word with a long-vowel spelling the engine sometimes
// picks ("Dahme B1 C4 i2" came back from play and set dots, not queens).
function voiceCellAction(norm) {
  if (/\b(dame|damen|dahme|dahmen|damit|deine|k[oö]nigin|krone|queen)\b/.test(norm)) return 'queen';
  if (/\b(punkt\w*|markier\w*|kreuz|dot)\b/.test(norm)) return 'mark';
  if (/\b(l[oö]sch\w*|leer\w*|entfern\w*|frei|weg|raus)\b/.test(norm)) return 'clear';
  if (/\b(setzen?|setze|platzier\w*)\b/.test(norm)) return 'queen';
  // Last resort, after every explicit verb: a word that merely SOUNDS like
  // "Dame" (see voiceIsQueenSoundalike). Never overrides a real verb.
  if (norm.split(' ').some(voiceIsQueenSoundalike)) return 'queen';
  return 'toggle';
}

// The action a whole-line/region fill carries. Bulk work is almost always
// dotting, so 'mark' is the default (unlike a bare cell, which toggles).
function voiceFillAction(norm) {
  if (/\b(l[oö]sch\w*|leer\w*|entfern\w*|frei|weg|raus)\b/.test(norm)) return 'clear';
  if (/\b(dame|damen|dahme|dahmen|damit|deine|k[oö]nigin|setzen?|setze|platzier\w*)\b/.test(norm)) return 'queen';
  if (/\b(durchschalt\w*|umschalt\w*|toggle)\b/.test(norm)) return 'toggle';
  // 'mark' is also the default, so an explicit marking verb has to be checked
  // BEFORE the soundalike fallback, or "Punkte Thema Spalte B" would place queens.
  if (/\b(punkt\w*|markier\w*|kreuz|dot)\b/.test(norm)) return 'mark';
  if (norm.split(' ').some(voiceIsQueenSoundalike)) return 'queen';
  return 'mark';
}

// A word made only of column letters, 2–4 of them ("kl", "klm"): spoken letters
// the recogniser glued together. Only ever consulted where a column is expected.
// Never a word the grammar already knows, whether or not it fits THIS board:
// "dann" / "dame" are made of column letters too, and "ka" / "em" are column
// aliases whose column simply doesn't exist on a small board (voiceCol drops
// those) — reading any of them as letters would mark columns nobody asked for.
function voiceIsColumnRun(tok) {
  if (!/^[a-n]{2,4}$/.test(tok)) return false;
  const has = (o) => Object.prototype.hasOwnProperty.call(o, tok);
  return !(
    has(VOICE_COL_WORDS) ||
    has(VOICE_NUM_WORDS) ||
    has(VOICE_COLOR_WORDS) ||
    VOICE_COLUMN_WORDS.has(tok) ||
    VOICE_ROW_WORDS.has(tok) ||
    VOICE_REGION_WORDS.has(tok) ||
    VOICE_EXCLUDE_WORDS.has(tok) ||
    VOICE_KNOWN_WORDS.has(tok) ||
    VOICE_KNOWN_RE.test(tok) ||
    voiceIsQueenSoundalike(tok)
  );
}

// Scan tokens into fill selectors, each one of:
//   { kind:'col', v } | { kind:'row', v } | { kind:'color', name } |
//   { kind:'regionAt', row, col }
// A unit word ("Spalte"/"Zeile"/"Region") sets the context for what follows:
// letters after "Spalte", numbers after "Zeile", and after "Region" either a
// colour ("Region Rot") or a cell that identifies the region ("Region von C3").
// Colours are self-identifying anywhere. Rows/cols are 0-based. Used for both
// the include and the exclude ("außer …") side of a fill.
function voiceScanSelectors(tokens, N) {
  // Pre-split glued letter+digit tokens ("c3") so "Region von C3" resolves.
  const flat = [];
  for (const tok of tokens) flat.push(...voiceSplitGlued(tok));
  const specs = [];
  let unit = null;
  let pendCol = null;
  let pendNum = null;
  const flushRegionAt = () => {
    if (pendCol !== null && pendNum !== null) {
      specs.push({ kind: 'regionAt', row: pendNum - 1, col: pendCol });
      pendCol = null;
      pendNum = null;
    }
  };
  for (const tok of flat) {
    if (VOICE_COLUMN_WORDS.has(tok)) {
      unit = 'col';
      pendCol = pendNum = null;
      continue;
    }
    if (VOICE_ROW_WORDS.has(tok)) {
      unit = 'row';
      pendCol = pendNum = null;
      continue;
    }
    if (VOICE_REGION_WORDS.has(tok)) {
      unit = 'region';
      pendCol = pendNum = null;
      continue;
    }
    const color = voiceColorKey(tok);
    if (color) {
      specs.push({ kind: 'color', name: color });
      continue;
    }
    if (unit === 'col') {
      const c = voiceCol(tok, N);
      if (c !== null) specs.push({ kind: 'col', v: c });
      else if (voiceIsColumnRun(tok)) {
        // "Spalten KL und m" / "KLM": the recogniser writes spoken letters as one
        // word. Not a known column word, so read it as the letters it is made of.
        for (const ch of tok) {
          const cc = voiceCol(ch, N);
          if (cc !== null) specs.push({ kind: 'col', v: cc });
        }
      }
    } else if (unit === 'row') {
      const n = voiceNum(tok, N);
      if (n !== null) specs.push({ kind: 'row', v: n - 1 });
    } else if (unit === 'region') {
      // A cell coordinate identifies the region it lies in.
      const c = voiceCol(tok, N);
      if (c !== null) {
        pendCol = c;
        flushRegionAt();
        continue;
      }
      const n = voiceNum(tok, N);
      if (n !== null) {
        pendNum = n;
        flushRegionAt();
      }
    }
  }
  return specs;
}

// Parse a German transcript into a structured command. Pure — safe in Node.
// Returns one of:
//   { type: 'cell', row, col, action }  action: 'toggle'|'queen'|'mark'|'clear'
//   { type: 'batch', action, cells }    several cells, one shared action
//   { type: 'action', action }          action: 'newGame'|'hint'|'check'|'undo'|'reset'
//   { type: 'stop' }                    stop listening
//   { type: 'none' }                    nothing recognised
export function parseVoiceCommand(transcript, N = 8) {
  const norm = voiceNormalize(transcript);
  if (!norm) return { type: 'none' };
  const tokens = norm.split(' ');

  // Stop listening — checked first so it always wins. Bare "aus" only counts
  // at the END of the utterance ("Mikrofon aus"): mid-sentence it's almost
  // always the ordinary preposition ("aus der Region D4"), most often a
  // mis-hearing of "außer" — anchoring here keeps that from being swallowed
  // as a stop command before the exclusion-phrase check below ever runs it.
  if (/\b(stop\w*|pause|h[oö]r\w* auf|ruhe)\b/.test(norm) || /\baus$/.test(norm)) return { type: 'stop' };

  // Whole-line/region fill: "Punkte Spalte B und C außer Rot". Split on the
  // exclusion marker, then scan each side into unit/colour selectors. Detected
  // before coordinates so a unit word wins over a stray letter/number.
  const excl = voiceFindExclude(tokens);
  const inclTokens = excl ? tokens.slice(0, excl.at) : tokens;
  const inclHasUnit = inclTokens.some(
    (t) =>
      VOICE_COLUMN_WORDS.has(t) ||
      VOICE_ROW_WORDS.has(t) ||
      VOICE_REGION_WORDS.has(t) ||
      voiceColorKey(t)
  );
  if (inclHasUnit) {
    const include = voiceScanSelectors(inclTokens, N);
    if (include.length) {
      const exclude = excl ? voiceScanSelectors(tokens.slice(excl.at + excl.len), N) : [];
      return { type: 'fill', action: voiceFillAction(norm), include, exclude };
    }
  }

  // One or more coordinates make it a cell command; the verb (if any) picks the
  // shared action. Several coordinates in one breath ("Punkte auf A2, B2, C3")
  // become a batch.
  const coords = voiceFindAllCoords(tokens, N);
  if (coords.length) {
    const action = voiceCellAction(norm);
    // Drop duplicates but keep order — a repeat in one breath is almost always a
    // recogniser hiccup, not intent.
    const seen = new Set();
    const cells = [];
    for (const c of coords) {
      const k = c.row + ',' + c.col;
      if (!seen.has(k)) {
        seen.add(k);
        cells.push(c);
      }
    }
    if (cells.length === 1) {
      return { type: 'cell', row: cells[0].row, col: cells[0].col, action };
    }
    return { type: 'batch', action, cells };
  }

  // No coordinate → a global action. Order matters: "zurücksetzen" contains
  // "zurück", so match reset before undo.
  // New game needs an explicit phrase ("neues Spiel", "Neustart", "neu
  // starten") — a BARE "neu" is deliberately NOT accepted: the recogniser often
  // clips the row number "neun" to "neu", and starting a whole new game (losing
  // the board) on that misfire is far worse than ignoring a lone "neu".
  if (/\bneu(es|e)?\s+spiel\b|\bneustart\b|\bneu\s+start\w*\b/.test(norm))
    return { type: 'action', action: 'newGame' };
  if (/\b(hinweis|tipp|hilfe)\b/.test(norm)) return { type: 'action', action: 'hint' };
  if (/\b(pr[uü]f\w*|check|kontrolle)\b/.test(norm)) return { type: 'action', action: 'check' };
  // Board reset needs an explicit phrase. A bare "leeren"/"löschen" is the
  // cell-clear verb — if the coordinate was mis-heard it must NOT wipe the whole
  // board, so it deliberately falls through to "none" here.
  if (
    /\b(zur[uü]cksetzen|reset|neu anfangen)\b/.test(norm) ||
    /\balles (l[oö]sch\w*|leer\w*)\b/.test(norm) ||
    /\bfeld (l[oö]sch\w*|leer\w*)\b/.test(norm)
  )
    return { type: 'action', action: 'reset' };
  if (/\b(zur[uü]ck|r[uü]ckg[aä]ngig|undo)\b/.test(norm)) return { type: 'action', action: 'undo' };

  // Confirm / dismiss / re-read — context commands for an open card (e.g. a hint
  // pop-up). Checked LAST, so a real cell/fill/action command containing a filler
  // like "ja"/"ok" wins (e.g. "ja C4 Dame" places C4, it isn't swallowed as
  // "apply"). Matched by exact token (not \b regex): ß/ü aren't \w, so a word
  // boundary before "ü" in "übernehmen" would never fire.
  const tokenSet = new Set(tokens);
  const anyToken = (...words) => words.some((w) => tokenSet.has(w));
  if (anyToken('ok', 'okay', 'okey', 'übernehmen', 'uebernehmen', 'annehmen', 'passt', 'jawohl', 'ja'))
    return { type: 'action', action: 'apply' };
  if (anyToken('schließen', 'schliessen', 'verwerfen', 'abbrechen', 'nein'))
    return { type: 'action', action: 'dismiss' };
  if (anyToken('vorlesen', 'wiederholen', 'wiederhole', 'wiederhol', 'nochmal') || /noch\s+(mal|einmal)/.test(norm))
    return { type: 'action', action: 'repeat' };

  return { type: 'none' };
}

// ---- Choosing among the recogniser's alternatives -------------------------
//
// A final result arrives as up to four ranked alternatives. The old rule took
// the first one that parsed to ANYTHING — but an unknown word in front of the
// coordinates still parses (as a plain toggle), so "Dahme B1 C4 i2" was accepted
// at once and a lower alternative with the real "Dame" was never looked at.
// Now each alternative is also scored by how much of it the grammar did not
// recognise, and the cleanest parsable one wins; ties go to the recogniser's own
// ranking, so a clean first alternative behaves exactly as before.

// Words the grammar knows in some role that the lists above don't already hold:
// verbs, global commands, confirm/dismiss words and the harmless fillers people
// put around a command. An incomplete list is safe by construction: an unknown
// word costs every alternative that carries it, so it only ever matters when
// alternatives DIFFER — and then the cleaner one is the better guess anyway.
const VOICE_KNOWN_WORDS = new Set([
  // verbs
  'dame', 'damen', 'dahme', 'dahmen', 'damit', 'deine', 'königin', 'koenigin', 'krone', 'queen',
  'setzen', 'setze', 'setz', 'kreuz', 'dot', 'frei', 'weg', 'raus', 'toggle',
  // global commands, stop, confirm / dismiss / repeat
  'neu', 'neue', 'neues', 'spiel', 'neustart', 'start', 'anfangen', 'reset', 'alles', 'feld',
  'zurücksetzen', 'zuruecksetzen', 'zurück', 'zurueck', 'rückgängig', 'rueckgaengig', 'undo',
  'hinweis', 'tipp', 'hilfe', 'check', 'kontrolle', 'pause', 'ruhe', 'aus',
  'ok', 'okay', 'okey', 'übernehmen', 'uebernehmen', 'annehmen', 'passt', 'jawohl', 'ja',
  'schließen', 'schliessen', 'verwerfen', 'abbrechen', 'nein',
  'vorlesen', 'wiederholen', 'wiederhole', 'wiederhol', 'nochmal', 'noch', 'mal', 'einmal',
  // exclusion phrases ("aus der", "bis auf") and everyday fillers
  'der', 'dem', 'den', 'des', 'die', 'das', 'bis', 'auf', 'und', 'in', 'bei', 'nach', 'von',
  'zu', 'an', 'am', 'im', 'mit', 'bitte', 'jetzt', 'dann', 'auch', 'plus', 'sowie',
]);
const VOICE_KNOWN_RE = /^(?:punkt\w*|markier\w*|l[oö]sch\w*|leer\w*|entfern\w*|platzier\w*|durchschalt\w*|umschalt\w*|stop\w*|pr[uü]f\w*|h[oö]r\w*)$/;

function voiceTokenKnown(tok, N) {
  return (
    voiceCol(tok, N) !== null ||
    voiceNum(tok, N) !== null ||
    voiceColorKey(tok) !== null ||
    VOICE_COLUMN_WORDS.has(tok) ||
    VOICE_ROW_WORDS.has(tok) ||
    VOICE_REGION_WORDS.has(tok) ||
    VOICE_EXCLUDE_WORDS.has(tok) ||
    VOICE_KNOWN_WORDS.has(tok) ||
    VOICE_KNOWN_RE.test(tok) ||
    voiceIsColumnRun(tok) ||
    voiceIsQueenSoundalike(tok)
  );
}

// The tokens of `transcript` the grammar could not place. A glued token like
// "e1c2a3b5" counts as known when every run in it is a column or a number.
export function voiceUnknownTokens(transcript, N = 8) {
  const norm = voiceNormalize(transcript);
  if (!norm) return [];
  return norm.split(' ').filter((tok) => !voiceSplitGlued(tok).every((part) => voiceTokenKnown(part, N)));
}

// Pick the alternative to act on: among those that parse to a real command, the
// one with the fewest unrecognised tokens; ties go to the earlier (= higher-
// ranked) one. Returns { cmd, used, index, noise }; with nothing parsable that is
// { type: 'none' } and the top alternative as `used`, exactly as before. PURE.
export function pickVoiceAlternative(alts, N = 8) {
  const list = Array.isArray(alts) ? alts : [];
  let best = null;
  for (let i = 0; i < list.length; i++) {
    const cmd = parseVoiceCommand(list[i], N);
    if (cmd.type === 'none') continue;
    const noise = voiceUnknownTokens(list[i], N).length;
    if (!best || noise < best.noise) best = { cmd, used: list[i], index: i, noise };
    if (noise === 0) break; // nothing can beat a clean parse
  }
  return best || { cmd: { type: 'none' }, used: list.length ? list[0] : '', index: 0, noise: 0 };
}

// Guard against a re-finalised recognition segment replaying an already-applied
// coordinate command. In `continuous` mode Chrome can finalise "i5" and then,
// a beat later, re-finalise the SAME utterance either extended ("i5 i6") or
// verb-completed ("i5 Dame"). Working on the raw transcript is unsafe — a leading
// verb governs every coordinate in the phrase, so stripping a shared prefix drops
// meaning ("Damen A2 B5" → tail "b5" would toggle, not place a queen). So we
// compare the *parsed effect per cell* instead: a genuine replay is the same cell
// with the same action (drop it); a new cell, or the same cell with a different
// action (a verb turned a toggle into a queen), is a real change (keep it).
//
// `prevKeys` is a Set of "r,c,action" keys from the immediately-prior voice
// coordinate command, or null when the chain is broken / the window lapsed (the
// caller owns that timing). Returns `{ apply, keys }`: `apply` is the subset of
// cells to actually act on, `keys` is the FULL key set of THIS command to
// remember for the next call (so a third re-finalise still recognises them).
// PURE. A *deliberately* repeated identical cell+action within the window is
// dropped too — an accepted, now-narrow trade for killing the re-finalise replay.
export function dedupeReplayCells(cells, action, prevKeys) {
  const keys = new Set();
  const apply = [];
  for (const cell of cells) {
    const k = cell.row + ',' + cell.col + ',' + action;
    keys.add(k);
    if (!prevKeys || !prevKeys.has(k)) apply.push(cell);
  }
  return { apply, keys };
}

// Is a final the recogniser's re-finalise of the previous one, completing a
// sentence it cut short? Chrome finalises mid-utterance ("Punkte Zeile 1") and
// then re-finalises the finished sentence ("Punkte Zeile 1 außer Region E1").
// True when `newText` strictly EXTENDS `prevText` word-for-word.
//
// This is deliberately only a *detector*: the caller re-parses the FULL new
// transcript and replaces the earlier command's effect with it. Nothing is ever
// cut from the text — that was the earlier bug, where stripping a shared prefix
// dropped a leading verb that governed the whole phrase.
// PURE; the caller owns the time window.
export function isRefinaliseExtension(prevText, newText) {
  const prev = voiceNormalize(prevText);
  const next = voiceNormalize(newText);
  if (!prev || !next) return false;
  return next.length > prev.length && next.startsWith(prev + ' ');
}

// Is the Web Speech API available? Safe to call in Node (returns false).
export function voiceSupported() {
  return (
    typeof window !== 'undefined' &&
    !!(window.SpeechRecognition || window.webkitSpeechRecognition)
  );
}

// Is speech synthesis (reading text aloud) available? Safe in Node.
export function voiceSpeechSupported() {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

// Read `text` aloud (German by default). Fails soft — if synthesis is missing or
// throws, onEnd still fires so callers can lift a "speaking" suppression. Any
// queued/ongoing utterance is cancelled first so hints don't pile up.
export function voiceSpeak(text, opts = {}) {
  const { lang = VOICE_LANG, onStart, onEnd } = opts;
  const done = () => {
    if (onEnd) onEnd();
  };
  try {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    if (!synth || !text || typeof window.SpeechSynthesisUtterance === 'undefined') {
      done();
      return false;
    }
    synth.cancel();
    const u = new window.SpeechSynthesisUtterance(String(text));
    u.lang = lang;
    if (onStart) u.onstart = onStart;
    u.onend = done;
    u.onerror = done;
    synth.speak(u);
    return true;
  } catch (e) {
    done();
    return false;
  }
}

// Stop any ongoing/queued speech. Fails soft.
export function voiceCancelSpeech() {
  try {
    if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
  } catch (e) {
    /* ignore */
  }
}

// Key words handed to the recogniser as contextual-biasing hints (SpeechRecognition
// .phrases, boost 0..10, default 1): the verbs and unit words whose mis-hearing
// costs the most ("Dame" → "damit"/"Dahme"), the global commands, and the colour
// names. Letters and numbers are deliberately NOT listed — boosting single
// letters would drag unrelated sounds towards them. Experimental, see the
// `local` option below.
export const VOICE_PHRASES = [
  ['Dame', 8], ['Damen', 8],
  ['Punkt', 5], ['Punkte', 5], ['löschen', 4], ['leeren', 4],
  ['Spalte', 5], ['Zeile', 5], ['Region', 5], ['außer', 5],
  ['Hinweis', 4], ['Prüfen', 4], ['Rückgängig', 4], ['Zurücksetzen', 4], ['Neues Spiel', 4], ['Stopp', 4],
  ['Rot', 3], ['Orange', 3], ['Gelb', 3], ['Grün', 3], ['Hellgrün', 3], ['Türkis', 3],
  ['Hellblau', 3], ['Blau', 3], ['Lila', 3], ['Rosa', 3], ['Braun', 3], ['Grau', 3],
];

// A thin, self-restarting wrapper around SpeechRecognition. It emits raw text
// only — parsing stays in parseVoiceCommand so the recogniser knows nothing
// about the game. Callbacks (all optional):
//   onInterim(text)          — live, not-yet-final transcript
//   onFinal(alternatives[])  — final result as ranked alternative strings
//   onStateChange(state)     — 'listening' | 'idle'
//   onError(kind)            — the SpeechRecognition error string
//   onInfo(info)             — only with `local`: what the experimental set-up
//                              actually did, { stage, local, availability,
//                              phrases, note } (stage 'installing' | 'ready')
//
// `local: true` (the app's default; changing it means building a new controller)
// tries two independent things before the first start, each failing soft on its
// own: on-device recognition (`processLocally`, only once SpeechRecognition
// .available() says the German language pack is there — installing it first if
// the browser offers to) and VOICE_PHRASES as biasing hints. Neither is assumed
// to work: browsers differ, and the result is reported through onInfo.
//
// Returns { start, stop, toggle, isListening }. Fails soft everywhere: if the
// API is missing or a call throws, nothing happens and the game is unaffected —
// the same graceful-degradation contract as audio.js / leaderboard.js.
export function createVoiceController(opts = {}) {
  const { lang = VOICE_LANG, onInterim, onFinal, onStateChange, onError, onInfo, local = false, installTimeoutMs = 20000 } = opts;
  const Ctor =
    typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

  let rec = null;
  let listening = false;
  let wantOn = false; // desired state; drives auto-restart when the engine stops
  let prepared = !local; // the experimental set-up runs once, before the first start
  let preparing = null;
  let localActive = false; // processLocally was really switched on
  let heardSomething = false; // any result yet — an error after that is not a set-up failure
  let fellBack = false; // the one fall-back to the online recogniser has been used

  // The `local` set-up. Never throws and always settles, so a start waiting on it
  // can never hang: every step is independent and any failure just means "this
  // part isn't active", which onInfo reports.
  function prepare() {
    if (prepared) return Promise.resolve();
    if (preparing) return preparing;
    preparing = (async () => {
      const info = { stage: 'ready', local: false, availability: 'nicht unterstützt', phrases: 0, note: '' };
      try {
        if (typeof Ctor.available === 'function' && 'processLocally' in rec) {
          const opt = { langs: [lang], processLocally: true };
          let st = await Ctor.available(opt);
          if ((st === 'downloadable' || st === 'downloading') && typeof Ctor.install === 'function') {
            if (onInfo) onInfo({ ...info, stage: 'installing', availability: st });
            // A language pack can take long on a slow link; never let it keep the
            // microphone from starting. On a timeout the download carries on in the
            // background and this session listens through the online recogniser.
            let timer;
            const timedOut = new Promise((resolve) => {
              timer = setTimeout(() => resolve('timeout'), installTimeoutMs);
            });
            const done = await Promise.race([Ctor.install(opt), timedOut]);
            clearTimeout(timer);
            if (done === 'timeout') info.note = 'Download dauert länger – vorerst Server-Erkennung';
            st = await Ctor.available(opt);
          }
          info.availability = String(st);
          if (st === 'available') {
            rec.processLocally = true;
            info.local = true;
            localActive = true;
          }
        }
      } catch (e) {
        info.note = 'lokal: ' + (e && e.message ? e.message : e);
      }
      try {
        // Hints ONLY together with on-device recognition: Chromium's online
        // recogniser rejects a recognition context that carries phrases
        // (`phrases-not-supported`), so handing them to it would take the
        // microphone away. Not local → no hints, plain online recognition.
        const Phrase = typeof window !== 'undefined' ? window.SpeechRecognitionPhrase : null;
        if (info.local && Phrase && 'phrases' in rec) {
          rec.phrases = VOICE_PHRASES.map(([p, boost]) => new Phrase(p, boost));
          info.phrases = VOICE_PHRASES.length;
        }
      } catch (e) {
        info.phrases = 0;
        info.note += (info.note ? ' · ' : '') + 'Hilfswörter: ' + (e && e.message ? e.message : e);
      }
      prepared = true;
      if (onInfo) onInfo(info);
    })().catch(() => {
      prepared = true;
    });
    return preparing;
  }

  // Back to plain online recognition: no on-device flag, and no phrase hints (the
  // online recogniser rejects those — see prepare()).
  function dropLocalSettings() {
    localActive = false;
    try {
      rec.processLocally = false;
    } catch (e) {
      /* ignore */
    }
    try {
      if ('phrases' in rec) rec.phrases = [];
    } catch (e) {
      /* ignore */
    }
  }

  function build() {
    if (rec || !Ctor) return rec;
    try {
      rec = new Ctor();
    } catch (e) {
      rec = null;
      return null;
    }
    rec.lang = lang;
    rec.continuous = true; // keep listening for many commands, not just one
    rec.interimResults = true; // show live text as the user speaks
    rec.maxAlternatives = 4; // more chances to recover a mis-heard letter

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          heardSomething = true;
          const alts = [];
          for (let a = 0; a < result.length; a++) alts.push(result[a].transcript);
          if (onFinal) onFinal(alts);
        } else {
          interim += result[0].transcript;
        }
      }
      if (interim && onInterim) onInterim(interim);
    };

    rec.onstart = () => {
      listening = true;
      if (onStateChange) onStateChange('listening');
    };

    rec.onerror = (event) => {
      const kind = event && event.error ? event.error : 'error';
      // On-device recognition that fails before it ever heard anything (language
      // not supported, service refused it) falls back ONCE to the online
      // recogniser instead of being reported as a dead microphone. The ordinary
      // onend restart then starts it again, now without processLocally.
      if (
        localActive &&
        !fellBack &&
        !heardSomething &&
        (kind === 'language-not-supported' || kind === 'service-not-allowed')
      ) {
        fellBack = true;
        localActive = false;
        dropLocalSettings();
        if (onInfo) onInfo({ stage: 'fallback', local: false, availability: kind, phrases: 0, note: '' });
        return;
      }
      // The online recogniser refusing the hints (an engine that does reject them,
      // reached through any route): drop them once and carry on without.
      if (kind === 'phrases-not-supported' && !fellBack) {
        fellBack = true;
        dropLocalSettings();
        if (onInfo) onInfo({ stage: 'fallback', local: false, availability: kind, phrases: 0, note: '' });
        return;
      }
      // 'no-speech'/'aborted' are benign; onend handles the restart. Surface the
      // rest (e.g. 'not-allowed' when mic permission is denied).
      if (onError) onError(kind);
    };

    rec.onend = () => {
      listening = false;
      if (wantOn) {
        // Continuous mode still stops after a pause on some engines — restart.
        try {
          rec.start();
          return;
        } catch (e) {
          wantOn = false;
        }
      }
      if (onStateChange) onStateChange('idle');
    };

    return rec;
  }

  function begin() {
    try {
      rec.start();
      return true;
    } catch (e) {
      // start() throws if already started — treat as listening.
      return listening;
    }
  }

  function start() {
    if (!Ctor) return false;
    if (!build()) return false;
    // A second start while the `local` set-up is still running (a language pack
    // can take a while) must not queue a second begin().
    if (wantOn && !prepared) return true;
    wantOn = true;
    if (listening) return true;
    if (prepared) return begin();
    // First start with `local`: set up, then listen — unless stop() came first.
    prepare().then(() => {
      if (wantOn && !listening) begin();
    });
    return true;
  }

  function stop() {
    wantOn = false;
    if (rec) {
      try {
        rec.stop();
      } catch (e) {
        /* ignore */
      }
    }
    listening = false;
  }

  return {
    start,
    stop,
    toggle() {
      return wantOn ? (stop(), false) : start();
    },
    isListening() {
      return listening;
    },
    // Does the user WANT it on? True from the click that starts it, also while the
    // `local` set-up is still running and `listening` is still false — the UI
    // toggle has to follow this, or a second click can't cancel a pending start.
    isActive() {
      return wantOn;
    },
  };
}
