// Pure-logic checks for parseVoiceCommand() — the German-transcript → command
// parser behind Voice Mode. No browser, no deps (voice.js touches `window` only
// inside the recogniser wrapper, never at import time):
//   node tests/logic/voice-parse.mjs
import {
  parseVoiceCommand,
  pickVoiceAlternative,
  voiceUnknownTokens,
  voiceIsQueenSoundalike,
  colognePhonetic,
  coordLabel,
  colLetter,
  dedupeReplayCells,
  isRefinaliseExtension,
  VOICE_MAX_SIZE,
} from '../../js/voice.js';
import { MAX_SIZE } from '../../js/settings.js';

let failed = 0;
function check(name, cond) {
  if (cond) {
    console.log('  ok   ' + name);
  } else {
    console.log('  FAIL ' + name);
    failed++;
  }
}
// Compact equality for the { type, row, col, action } shape.
function cellIs(cmd, row, col, action) {
  return (
    cmd.type === 'cell' && cmd.row === row && cmd.col === col && (!action || cmd.action === action)
  );
}
function actionIs(cmd, action) {
  return cmd.type === 'action' && cmd.action === action;
}

// --- Coordinate labelling maps the way the data model expects. ---
check('coordLabel(3,2) === "C4"', coordLabel(3, 2) === 'C4');
check('colLetter(0) === "A"', colLetter(0) === 'A');
check('colLetter(11) === "L"', colLetter(11) === 'L');

// --- Bare coordinate → toggle (cycles like a tap). Letter=col, number=row. ---
check('"C4" → toggle (3,2)', cellIs(parseVoiceCommand('C4', 8), 3, 2, 'toggle'));
check('"c 4" spaced → (3,2)', cellIs(parseVoiceCommand('c 4', 8), 3, 2, 'toggle'));
check('"4c" reversed glued → (3,2)', cellIs(parseVoiceCommand('4c', 8), 3, 2, 'toggle'));

// --- German spelling alphabet + spoken number words. ---
check('"Cäsar vier" → (3,2)', cellIs(parseVoiceCommand('Cäsar vier', 8), 3, 2));
check('"anton eins" → (0,0)', cellIs(parseVoiceCommand('anton eins', 8), 0, 0));
check('"ludwig zwölf" on 12 → (11,11)', cellIs(parseVoiceCommand('ludwig zwölf', 12), 11, 11));
// The board can go to 14 (see MAX_SIZE), so the grammar has to reach column N
// and row 14 — a size the parser can't name is one Voice Mode silently can't
// play, and nothing else in the app would notice.
check('"nordpol vierzehn" on 14 → (13,13)', cellIs(parseVoiceCommand('nordpol vierzehn', 14), 13, 13));
check('"martha dreizehn" on 14 → (12,12)', cellIs(parseVoiceCommand('martha dreizehn', 14), 12, 12));
check('"N14" glued on 14 → (13,13)', cellIs(parseVoiceCommand('N14', 14), 13, 13));
// …and must NOT reach past the board it is on. This is what keeps a bare "n"
// (how a recogniser renders the clipped article "'n") from firing on an 8x8.
check('"n8" on 8 → no cell', !parseVoiceCommand('n8', 8) || parseVoiceCommand('n8', 8).type !== 'cell');
check('"martha drei" on 12 → no cell', !parseVoiceCommand('martha drei', 12) || parseVoiceCommand('martha drei', 12).type !== 'cell');
check('colLetter(13) is "N"', colLetter(13) === 'N');
check('coordLabel(13,13) is "N14"', coordLabel(13, 13) === 'N14');
// The grammar's reach and the app's biggest board are two constants in two
// pure modules; nothing at runtime compares them, so this is where they meet.
check(`VOICE_MAX_SIZE (${VOICE_MAX_SIZE}) covers MAX_SIZE (${MAX_SIZE})`, VOICE_MAX_SIZE >= MAX_SIZE);
check(
  `every column up to MAX_SIZE is nameable`,
  Array.from({ length: MAX_SIZE }, (_, c) => colLetter(c).toLowerCase()).every(
    (letter) => cellIs(parseVoiceCommand(`${letter} 1`, MAX_SIZE), 0, letter.charCodeAt(0) - 97)
  )
);
check('number-before-letter "vier cäsar" → (3,2)', cellIs(parseVoiceCommand('vier cäsar', 8), 3, 2));

// --- Action verbs pick the cell action. ---
check('"C4 Dame" → queen', cellIs(parseVoiceCommand('C4 Dame', 8), 3, 2, 'queen'));
check('"Dame auf C4" → queen', cellIs(parseVoiceCommand('Dame auf C4', 8), 3, 2, 'queen'));
check('"C4 setzen" → queen', cellIs(parseVoiceCommand('C4 setzen', 8), 3, 2, 'queen'));
check('"C4 Punkt" → mark', cellIs(parseVoiceCommand('C4 Punkt', 8), 3, 2, 'mark'));
check('"C4 markieren" → mark', cellIs(parseVoiceCommand('C4 markieren', 8), 3, 2, 'mark'));
check('"C4 leeren" → clear', cellIs(parseVoiceCommand('C4 leeren', 8), 3, 2, 'clear'));
check('"C4 löschen" → clear', cellIs(parseVoiceCommand('C4 löschen', 8), 3, 2, 'clear'));
// "Dame(n)" is often mis-heard as the everyday word "damit" — must still act
// as the queen verb, not fall through to the default toggle.
check('"damit C4" → queen ("damit" mis-hearing of "Dame")', cellIs(parseVoiceCommand('damit C4', 8), 3, 2, 'queen'));
check(
  '"damit C4 B1 D6" → batch queen of 3 ("damit" mis-hearing of "Dame")',
  batchIs(parseVoiceCommand('damit C4 B1 D6', 8), 'queen', [[3, 2], [0, 1], [5, 3]])
);
// Same story with "deine" ("C4 deine" for "C4 Dame", reported from play).
check('"C4 deine" → queen ("deine" mis-hearing of "Dame")', cellIs(parseVoiceCommand('C4 deine', 8), 3, 2, 'queen'));
check('"Deine auf C4" → queen', cellIs(parseVoiceCommand('Deine auf C4', 8), 3, 2, 'queen'));
check(
  '"deine C4 B1" → batch queen of 2',
  batchIs(parseVoiceCommand('deine C4 B1', 8), 'queen', [[3, 2], [0, 1]])
);
// And the long-vowel spelling "Dahme(n)" ("Dahme B1 C4 i2", reported from play:
// it fell through to the default toggle and set dots instead of queens).
check(
  '"Dahme B1 C4 i2" → batch queen of 3 ("Dahme" = "Dame")',
  batchIs(parseVoiceCommand('Dahme B1 C4 i2', 9), 'queen', [[0, 1], [3, 2], [1, 8]])
);
check('"Dahme C4" → queen', cellIs(parseVoiceCommand('Dahme C4', 8), 3, 2, 'queen'));
check('"C4 Dahme" → queen', cellIs(parseVoiceCommand('C4 Dahme', 8), 3, 2, 'queen'));
check('"Dahmen C4 B1" → batch queen of 2', batchIs(parseVoiceCommand('Dahmen C4 B1', 8), 'queen', [[3, 2], [0, 1]]));

// --- Out-of-range coordinates are rejected, not clamped. ---
check('col L on a 5-board → none', parseVoiceCommand('ludwig eins', 5).type === 'none');
check('row 9 on an 8-board → none', parseVoiceCommand('a neun', 8).type === 'none');

// --- Several coordinates in one breath → a batch with one shared action. ---
function batchIs(cmd, action, cells) {
  if (cmd.type !== 'batch' || cmd.action !== action) return false;
  if (cmd.cells.length !== cells.length) return false;
  return cmd.cells.every((c, i) => c.row === cells[i][0] && c.col === cells[i][1]);
}
check(
  '"Punkte auf A2, B2, C3" → batch mark of 3',
  batchIs(parseVoiceCommand('Punkte auf A2, B2, C3', 8), 'mark', [[1, 0], [1, 1], [2, 2]])
);
check(
  '"A2 B2" (no verb) → batch toggle of 2',
  batchIs(parseVoiceCommand('A2 B2', 8), 'toggle', [[1, 0], [1, 1]])
);
check(
  '"Damen auf A2 und B5" → batch queen of 2',
  batchIs(parseVoiceCommand('Damen auf A2 und B5', 8), 'queen', [[1, 0], [4, 1]])
);
check(
  '"Cäsar vier Dora zwei" spelled → batch of 2',
  batchIs(parseVoiceCommand('Cäsar vier Dora zwei', 8), 'toggle', [[3, 2], [1, 3]])
);

// --- "Punkt" written as a full stop. Reported from play: "Punkt F7 G7" came
// back as ".f7g7", the stop was stripped as punctuation, and with queen-first
// cycling both cells got queens. A stop opening the utterance, or glued to the
// front of a word after a space, is the spoken word; a trailing one is not. ---
check('".f7g7" (the reported transcript) → batch mark F7 G7', batchIs(parseVoiceCommand('.f7g7', 8), 'mark', [[6, 5], [6, 6]]));
check('". F7 G7" (stop, then a space) → batch mark', batchIs(parseVoiceCommand('. F7 G7', 8), 'mark', [[6, 5], [6, 6]]));
check('"  .C4" (leading blanks) → mark', cellIs(parseVoiceCommand('  .C4', 8), 3, 2, 'mark'));
check('"·C4" (middle dot) → mark', cellIs(parseVoiceCommand('·C4', 8), 3, 2, 'mark'));
check('"A1 .B2" (stop glued in front mid-utterance) → batch mark', batchIs(parseVoiceCommand('A1 .B2', 8), 'mark', [[0, 0], [1, 1]]));
check('"C4." (trailing stop) stays a toggle', cellIs(parseVoiceCommand('C4.', 8), 3, 2, 'toggle'));
check('"F7 G7." (trailing stop) stays a batch toggle', batchIs(parseVoiceCommand('F7 G7.', 8), 'toggle', [[6, 5], [6, 6]]));
check('"Dame C4. B1" (sentence stop) stays queen', batchIs(parseVoiceCommand('Dame C4. B1', 8), 'queen', [[3, 2], [0, 1]]));
check('".Dame C4" → the explicit verb still wins', cellIs(parseVoiceCommand('.Dame C4', 8), 3, 2, 'queen'));
check('"." alone → none', parseVoiceCommand('.', 8).type === 'none');
check('".f7g7" leaves no unknown token', voiceUnknownTokens('.f7g7', 8).length === 0);
// A repeat in one breath collapses to a single cell (not a 2-cell batch).
check('"A2 A2" → single cell (deduped)', cellIs(parseVoiceCommand('A2 A2', 8), 1, 0));
// Invalid coordinates drop out of a batch; one survivor → a plain cell command.
check(
  '"Punkt auf A2 und L1" on 5-board → just A2',
  cellIs(parseVoiceCommand('Punkt auf A2 und L1', 5), 1, 0, 'mark')
);

// --- Whole-line / region fills with an exclusion set. ---
function specEq(s, w) {
  if (s.kind !== w[0]) return false;
  if (w[0] === 'color') return s.name === w[1];
  if (w[0] === 'regionAt') return s.row === w[1] && s.col === w[2];
  return s.v === w[1]; // col / row
}
function specsEqual(got, want) {
  return got.length === want.length && got.every((s, i) => specEq(s, want[i]));
}
function fillIs(cmd, action, include, exclude) {
  return (
    cmd.type === 'fill' &&
    cmd.action === action &&
    specsEqual(cmd.include, include) &&
    specsEqual(cmd.exclude, exclude)
  );
}
check(
  '"Punkte Spalte B und C außer rot" → fill mark, cols B/C, except red',
  fillIs(parseVoiceCommand('Punkte Spalte B und C außer rot', 8), 'mark', [['col', 1], ['col', 2]], [['color', 'red']])
);
check(
  '"Punkte Zeile 2 und 3 außer Spalte D" → fill mark, rows 2/3, except col D',
  fillIs(parseVoiceCommand('Punkte Zeile zwei und drei außer Spalte D', 8), 'mark', [['row', 1], ['row', 2]], [['col', 3]])
);
check(
  '"leere Spalte A" → fill clear of col A',
  fillIs(parseVoiceCommand('leere Spalte A', 8), 'clear', [['col', 0]], [])
);
check(
  '"Punkte grün" → fill mark of the green region',
  fillIs(parseVoiceCommand('Punkte grün', 8), 'mark', [['color', 'green']], [])
);
// A bare coordinate list stays a batch (no unit word → not a fill).
check('"A2 B2" stays a batch (not a fill)', parseVoiceCommand('A2 B2', 8).type === 'batch');

// Region-by-cell: name a region by a cell that lies in it.
check(
  '"Punkte Region von C3" → fill mark, region at C3',
  fillIs(parseVoiceCommand('Punkte Region von C3', 8), 'mark', [['regionAt', 2, 2]], [])
);
check(
  '"Punkte Spalte B außer Region C3" → col B, except region at C3',
  fillIs(parseVoiceCommand('Punkte Spalte B außer Region C3', 8), 'mark', [['col', 1]], [['regionAt', 2, 2]])
);
// "außer" is often mis-heard as the plain preposition "aus der"/"aus dem"/"aus
// den", and "bis auf" is a natural spoken alternative — both must still parse
// as an exclusion, not fall through to "stop" or an unfiltered include.
check(
  '"Spalte D aus der Region C3" → col D, except region at C3',
  fillIs(parseVoiceCommand('Spalte D aus der Region C3', 8), 'mark', [['col', 3]], [['regionAt', 2, 2]])
);
check(
  '"Punkte Spalte B bis auf rot" → col B, except red',
  fillIs(parseVoiceCommand('Punkte Spalte B bis auf rot', 8), 'mark', [['col', 1]], [['color', 'red']])
);
// "alles" was dropped: dotting the whole board has no solving logic, so it's not
// a fill command any more.
check('"Punkte alles" is not a fill', parseVoiceCommand('Punkte alles', 8).type !== 'fill');
// A colour still wins inside a region context ("Region Rot" = the red region).
check(
  '"Punkte Region rot" → colour, not region-at',
  fillIs(parseVoiceCommand('Punkte Region rot', 8), 'mark', [['color', 'red']], [])
);

// --- Context commands for an open card (hint pop-up). ---
check('"ok" → apply', actionIs(parseVoiceCommand('ok', 8), 'apply'));
check('"übernehmen" → apply (ü boundary)', actionIs(parseVoiceCommand('übernehmen', 8), 'apply'));
check('"schließen" → dismiss', actionIs(parseVoiceCommand('schließen', 8), 'dismiss'));
check('"wiederholen" → repeat', actionIs(parseVoiceCommand('wiederholen', 8), 'repeat'));
check('"vorlesen" → repeat', actionIs(parseVoiceCommand('vorlesen', 8), 'repeat'));

// --- A1: a real cell/fill command beats a leading filler word (ja/ok/…). ---
check('"ja C4 Dame" → cell C4 queen (filler doesn\'t hijack)', cellIs(parseVoiceCommand('ja C4 Dame', 8), 3, 2, 'queen'));
check('"okay C3 Punkt" → cell C3 mark', cellIs(parseVoiceCommand('okay C3 Punkt', 8), 2, 2, 'mark'));

// --- A2: a bare cell-clear verb must NOT reset the whole board. ---
check('bare "leeren" → NOT reset (falls through to none)', parseVoiceCommand('leeren', 8).type === 'none');
check('bare "löschen" → NOT reset', parseVoiceCommand('löschen', 8).type === 'none');
check('"C6 leeren" → cell clear (coordinate kept)', cellIs(parseVoiceCommand('C6 leeren', 8), 5, 2, 'clear'));
check('"alles leeren" → reset (explicit)', actionIs(parseVoiceCommand('alles leeren', 8), 'reset'));
check('"ganzes Feld leeren" → reset (explicit)', actionIs(parseVoiceCommand('ganzes Feld leeren', 8), 'reset'));

// --- Global actions (no coordinate present). ---
check('"neues Spiel" → newGame', actionIs(parseVoiceCommand('neues Spiel', 8), 'newGame'));
check('"Neustart" → newGame', actionIs(parseVoiceCommand('Neustart', 8), 'newGame'));
check('"neu starten" → newGame', actionIs(parseVoiceCommand('neu starten', 8), 'newGame'));
// A BARE "neu" must NOT start a new game: the recogniser often clips the row
// number "neun" to "neu", and losing the board on that misfire is far worse
// than ignoring a lone "neu".
check('bare "neu" → NOT newGame (neun/neu clip guard)', parseVoiceCommand('neu', 8).type === 'none');
check('bare "neun" → NOT newGame', parseVoiceCommand('neun', 8).type !== 'action');
check('"Hinweis" → hint', actionIs(parseVoiceCommand('Hinweis bitte', 8), 'hint'));
check('"Tipp" → hint', actionIs(parseVoiceCommand('Tipp', 8), 'hint'));
check('"prüfen" → check', actionIs(parseVoiceCommand('prüfen', 8), 'check'));
check('"zurück" → undo', actionIs(parseVoiceCommand('zurück', 8), 'undo'));
check('"rückgängig" → undo', actionIs(parseVoiceCommand('rückgängig', 8), 'undo'));
// "zurücksetzen" contains "zurück": reset must win over undo.
check('"zurücksetzen" → reset (not undo)', actionIs(parseVoiceCommand('zurücksetzen', 8), 'reset'));

// --- Stop always wins. ---
check('"stopp" → stop', parseVoiceCommand('stopp', 8).type === 'stop');
check('"pause" → stop', parseVoiceCommand('pause', 8).type === 'stop');
check('"Mikrofon aus" → stop (bare "aus" at the end)', parseVoiceCommand('Mikrofon aus', 8).type === 'stop');
// Mid-sentence "aus" is the ordinary preposition, most often a mis-hearing of
// "außer" ("Spalte D aus der Region D4") — must NOT be swallowed as stop.
check(
  '"Spalte D aus der Region D4" → fill, not stop',
  parseVoiceCommand('Spalte D aus der Region D4', 8).type === 'fill'
);

// --- Garbage / empty → none. ---
check('empty → none', parseVoiceCommand('', 8).type === 'none');
check('"guten morgen" → none', parseVoiceCommand('guten morgen', 8).type === 'none');

// --- Re-finalise replay guard: Chrome can finalise "i5" then re-finalise the
// SAME utterance ("i5 i6" / "i5 Dame"). dedupeReplayCells drops a cell only when
// the *same cell + same action* recurs, comparing parsed effect, not raw text. ---
function cellsEq(list, want) {
  return list.length === want.length && list.every((c, i) => c.row === want[i][0] && c.col === want[i][1]);
}
function keySet(...triples) {
  return new Set(triples.map(([r, c, a]) => `${r},${c},${a}`));
}
// No previous keys → everything applies; keys reflect the whole command.
{
  const r = dedupeReplayCells([{ row: 4, col: 8 }], 'toggle', null);
  check('replay: first command applies fully', cellsEq(r.apply, [[4, 8]]));
  check('replay: keys capture the command', r.keys.has('4,8,toggle'));
}
// "i5" then batch "i5 i6" (same action): I5 is a replay → only I6 survives.
check(
  'replay: "i5" then "i5 i6" toggle → apply only I6',
  cellsEq(dedupeReplayCells([{ row: 4, col: 8 }, { row: 5, col: 8 }], 'toggle', keySet([4, 8, 'toggle'])).apply, [[5, 8]])
);
// "i5" (toggle) then "i5 Dame" (queen): SAME cell, DIFFERENT action → still applies
// (a verb-completed re-finalise must upgrade the cell, not be dropped).
check(
  'replay: "i5" toggle then "i5" queen → still applies (action changed)',
  cellsEq(dedupeReplayCells([{ row: 4, col: 8 }], 'queen', keySet([4, 8, 'toggle'])).apply, [[4, 8]])
);
// Exact re-finalise (same cell, same action) → nothing applies.
check(
  'replay: exact re-finalise applies nothing',
  dedupeReplayCells([{ row: 4, col: 8 }], 'toggle', keySet([4, 8, 'toggle'])).apply.length === 0
);
// Verb-governed batch "Damen A2 B5" re-finalised: A2 replay drops, B5 stays a queen.
check(
  'replay: batch-queen re-finalise keeps the new queen cell',
  cellsEq(dedupeReplayCells([{ row: 1, col: 0 }, { row: 4, col: 1 }], 'queen', keySet([1, 0, 'queen'])).apply, [[4, 1]])
);
// keys always reflect the FULL new command, so a third re-finalise still matches.
check(
  'replay: keys reflect the full command for the next round',
  (() => {
    const { keys } = dedupeReplayCells([{ row: 4, col: 8 }, { row: 5, col: 8 }], 'toggle', keySet([4, 8, 'toggle']));
    return keys.has('4,8,toggle') && keys.has('5,8,toggle');
  })()
);

// --- Cut-short sentence detection: Chrome finalises "Punkte Zeile 1" before the
// player has said "außer Region E1". isRefinaliseExtension spots the completion
// so the caller can roll the premature fill back and apply the finished one. ---
check(
  'refinalise: "Punkte Zeile 1" → "… außer Region E1" is an extension',
  isRefinaliseExtension('Punkte Zeile 1', 'Punkte Zeile 1 außer Region E1')
);
check(
  'refinalise: each progressive step extends the last',
  isRefinaliseExtension('Punkte Zeile 1', 'Punkte Zeile 1 außer') &&
    isRefinaliseExtension('Punkte Zeile 1 außer', 'Punkte Zeile 1 außer Region') &&
    isRefinaliseExtension('Punkte Zeile 1 außer Region', 'Punkte Zeile 1 außer Region E1')
);
// Identical text is a plain repeat, not a completion — nothing to roll back.
check('refinalise: identical text is not an extension', !isRefinaliseExtension('Punkte Zeile 1', 'Punkte Zeile 1'));
// A different sentence must never be treated as a correction of the last one.
check(
  'refinalise: unrelated sentence is not an extension',
  !isRefinaliseExtension('Punkte Zeile 1', 'Punkte Spalte C außer rot')
);
// A shared word-prefix that is not a word boundary must not count ("1" vs "10").
check('refinalise: "Zeile 1" → "Zeile 10" is not an extension', !isRefinaliseExtension('Punkte Zeile 1', 'Punkte Zeile 10'));
// Casing/punctuation are normalised away, like everywhere else in the parser.
check(
  'refinalise: normalises case and punctuation',
  isRefinaliseExtension('Punkte Zeile 1', 'punkte zeile 1, außer region E1')
);
// Empty input on either side is never an extension.
check('refinalise: empty prev → false', !isRefinaliseExtension('', 'Punkte Zeile 1'));
check('refinalise: empty new → false', !isRefinaliseExtension('Punkte Zeile 1', ''));
// A shrinking re-finalise is not an extension either.
check('refinalise: shorter text → false', !isRefinaliseExtension('Punkte Zeile 1 außer Region E1', 'Punkte Zeile 1'));

// --- Glued coordinates: a recogniser can emit a whole run as ONE token. ---
// Reported from play: five spoken coordinates came back as "Damen e1c2a3b5 D4"
// and only "D4" was placed — the glued part matched no pattern and was dropped.
// The board is the one from that debug export (5x5, solution cols [4,2,0,3,1]).
const GLUED_FIVE = [[0, 4], [1, 2], [2, 0], [4, 1], [3, 3]]; // E1 C2 A3 B5 D4, in spoken order
check(
  '"Damen e1c2a3b5 D4" → batch queen of all five (the reported utterance)',
  batchIs(parseVoiceCommand('Damen e1c2a3b5 D4', 5), 'queen', GLUED_FIVE)
);
// All four alternatives the recogniser offered for it must mean the same thing.
for (const alt of [
  'Damen e1c2a3b5 D4',
  'Damen e1c2a3 B5 D4',
  'Damen e1c2 A3 B5 D4',
  'Damen e1c2 A3 B5 D 4',
]) {
  check(`reported alternative "${alt}" → the same five queens`, batchIs(parseVoiceCommand(alt, 5), 'queen', GLUED_FIVE));
}
check('"a1b2" → batch of two', batchIs(parseVoiceCommand('a1b2', 8), 'toggle', [[0, 0], [1, 1]]));
check('digit-first runs "1a2b" pair the same way', batchIs(parseVoiceCommand('1a2b', 8), 'toggle', [[0, 0], [1, 1]]));
check('two-digit rows survive gluing: "a10b5" on a 10-board', batchIs(parseVoiceCommand('a10b5', 10), 'toggle', [[9, 0], [4, 1]]));
check('a single glued pair is unchanged: "c4"', cellIs(parseVoiceCommand('c4', 8), 3, 2, 'toggle'));
check('a glued out-of-range pair is still dropped: "c9" on 8', parseVoiceCommand('c9', 8).type === 'none');
// The fill side shares the splitter: "Region von C3" resolves through a glued token.
check(
  'fill: "Punkte Region von c3" still resolves the region by its cell',
  (() => {
    const c = parseVoiceCommand('Punkte Region von c3', 8);
    return c.type === 'fill' && c.include.length === 1 && c.include[0].kind === 'regionAt' && c.include[0].row === 2 && c.include[0].col === 2;
  })()
);

// --- Column letters glued into one word after "Spalte" (reported from play). ---
// "Punkte Spalten KL und m außer dunkelblau grau und grün" set only column M's dots
// (the glued "KL" matched nothing), a variant with "KLM" set none, and "kl&m" carries
// a character that separated nothing. The reported board is 13x13.
{
  const COLS_KLM = [10, 11, 12];
  const cols = (c) => c.include.filter((x) => x.kind === 'col').map((x) => x.v);
  const colours = (c) => c.exclude.filter((x) => x.kind === 'color').map((x) => x.name);
  for (const t of [
    'Punkte Spalten KL und m außer dunkelblau grau und grün',
    'Punkte Spalten KLM außer dunkelblau grau und grün',
    'Punkte Spalten kl&m außer dunkelblau-grau und grün',
    'Punkte Spalten kl&m außer dunkelblau grau und grün',
  ]) {
    const c = parseVoiceCommand(t, 13);
    check(
      `reported: "${t}" → mark fill of columns K L M, except blue/gray/green`,
      c.type === 'fill' && c.action === 'mark' && JSON.stringify(cols(c)) === JSON.stringify(COLS_KLM) &&
        JSON.stringify(colours(c)) === '["blue","gray","green"]'
    );
  }
  check('"dunkelblau" is the dark blue', parseVoiceCommand('Punkte Region dunkelblau', 13).include[0].name === 'blue');
  check('"Spalte ab" → columns A and B', JSON.stringify(cols(parseVoiceCommand('Punkte Spalte ab', 8))) === '[0,1]');
  check('a known column word still wins over the letter-run reading ("be" = B)', JSON.stringify(cols(parseVoiceCommand('Punkte Spalte be', 8))) === '[1]');
  // Review findings on the PR: the letter-run reading must not touch grammar words.
  check('"Spalte B und dann C" keeps only B and C ("dann" is a filler, not D-A-N-N)', JSON.stringify(cols(parseVoiceCommand('Punkte Spalte B und dann C', 8))) === '[1,2]');
  {
    const c = parseVoiceCommand('Damen Spalte B Dame', 8);
    check('"Spalte B Dame" is a queen fill of B only', c.type === 'fill' && c.action === 'queen' && JSON.stringify(cols(c)) === '[1]');
  }
  check('a column alias that does not exist on this board is ignored, not spelled out ("ka" on 8)', parseVoiceCommand('Punkte Spalte ka', 8).type === 'none');
  check('… likewise "em" on 12', parseVoiceCommand('Punkte Spalte em', 12).type === 'none');
  check('the alias still works where its column exists ("ka" on 13 → K)', JSON.stringify(cols(parseVoiceCommand('Punkte Spalte ka', 13))) === '[10]');
  check('letters beyond the board are dropped, not misfired ("Spalte kl" on 8)', parseVoiceCommand('Punkte Spalte kl', 8).type === 'none');
  check('"&" separates like a space: "C4&B1" → two cells', batchIs(parseVoiceCommand('C4&B1', 8), 'toggle', [[3, 2], [0, 1]]));
  check('unknown-token count: a glued column run is known', voiceUnknownTokens('Punkte Spalten KL und m', 13).length === 0);
}

// --- Kölner Phonetik: pinned to published reference values. ---
check('phonetik: Wikipedia → 3412', colognePhonetic('Wikipedia') === '3412');
check('phonetik: Müller-Lüdenscheidt → 65752682', colognePhonetic('Müller-Lüdenscheidt') === '65752682');
check('phonetik: Breschnew → 17863', colognePhonetic('Breschnew') === '17863');
check('phonetik: empty / non-letters → ""', colognePhonetic('') === '' && colognePhonetic('123') === '');

// --- Words that SOUND like "Dame" count as the queen verb (never an explicit one). ---
for (const w of ['Dahme', 'Damme', 'Tame', 'Thema', 'Daumen', 'Dahmen']) {
  check(`soundalike: "${w}" is taken for Dame`, voiceIsQueenSoundalike(w.toLowerCase()));
  check(`"${w} C4" → queen`, cellIs(parseVoiceCommand(w + ' C4', 8), 3, 2, 'queen'));
}
// …and the look-alikes it must NOT take: function words, the exclusion phrase,
// and words that share the code but not the shape.
for (const w of ['dem', 'den', 'dann', 'denn', 'dumm', 'damm', 'dumpf', 'damals', 'mit', 'name', 'rot']) {
  check(`soundalike: "${w}" is NOT taken for Dame`, !voiceIsQueenSoundalike(w));
}
check('"dann C4" stays a plain toggle', cellIs(parseVoiceCommand('dann C4', 8), 3, 2, 'toggle'));
check('"dem C4" stays a plain toggle', cellIs(parseVoiceCommand('dem C4', 8), 3, 2, 'toggle'));
// An explicit verb always beats the soundalike.
// ("Tame" is only a soundalike; "Dahme" is a listed verb and is checked first.)
check('"Punkt Tame C4" → mark (an explicit verb beats a soundalike)', cellIs(parseVoiceCommand('Punkt Tame C4', 8), 3, 2, 'mark'));
// The exclusion phrase "aus dem" must not turn a dot-fill into a queen-fill.
{
  const c = parseVoiceCommand('Punkte Spalte B aus dem Rot', 8);
  check('fill "… aus dem Rot" stays a mark fill', c.type === 'fill' && c.action === 'mark');
}
// A marking verb beats a soundalike in a fill too (review finding on the PR):
// "mark" is the fill default, so the explicit verb must be checked before it.
for (const t of ['Punkte Thema Spalte B', 'Markiere Daumen Zeile 1', 'Punkt Tame Zeile 2']) {
  const c = parseVoiceCommand(t, 8);
  check(`fill: "${t}" stays a mark fill`, c.type === 'fill' && c.action === 'mark');
}
check(
  'fill: "Dahme Zeile 1" → queen fill',
  (() => {
    const c = parseVoiceCommand('Dahme Zeile 1', 8);
    return c.type === 'fill' && c.action === 'queen';
  })()
);

// --- Unknown-token count: how much of an utterance the grammar could not place. ---
check('unknown: a clean command has none', voiceUnknownTokens('Dame C4 B1 und D6', 8).length === 0);
check('unknown: fillers are not noise', voiceUnknownTokens('bitte Punkte auf C4', 8).length === 0);
check('unknown: a stranger is reported', JSON.stringify(voiceUnknownTokens('Dame C4 flurb', 8)) === '["flurb"]');
check('unknown: a glued run of coordinates is known', voiceUnknownTokens('e1c2a3b5', 5).length === 0);
check('unknown: an out-of-range letter is noise', voiceUnknownTokens('Dame z4', 8).length === 1);
check('unknown: empty → none', voiceUnknownTokens('', 8).length === 0);

// --- Choosing among alternatives: cleanest parsable one, ties to the ranking. ---
{
  const pick = (alts, N = 8) => pickVoiceAlternative(alts, N);
  // The failure this exists for: an unknown word in front still PARSES (as a
  // toggle), so the old "first that parses" took it and never looked further.
  let r = pick(['flurb C4 B1', 'Dame C4 B1']);
  check('pick: a lower, clean alternative beats a higher one with an unknown word', r.index === 1 && r.cmd.action === 'queen');
  r = pick(['Dame C4', 'Punkte C4']);
  check('pick: a clean first alternative is kept (ties go to the ranking)', r.index === 0 && r.cmd.action === 'queen');
  r = pick(['flurb C4', 'quark C4']);
  check('pick: equally noisy → the first one, as before', r.index === 0);
  r = pick(['hmm hmm', 'Dame C4']);
  check('pick: an unparsable alternative is skipped', r.index === 1 && r.cmd.type === 'cell');
  r = pick(['hmm hmm', 'brrr']);
  check('pick: nothing parses → none, with the top alternative as `used`', r.cmd.type === 'none' && r.used === 'hmm hmm' && r.index === 0);
  r = pick([]);
  check('pick: no alternatives → none', r.cmd.type === 'none' && r.used === '');
  r = pick(null);
  check('pick: null → none, never throws', r.cmd.type === 'none');
  // The two reported cases end to end, as the recogniser delivered them.
  r = pick(['Damen e1c2a3b5 D4', 'Damen e1c2a3 B5 D4', 'Damen e1c2 A3 B5 D4', 'Damen e1c2 A3 B5 D 4'], 5);
  check('pick: the reported five-queen utterance → first alternative, five queens', r.index === 0 && batchIs(r.cmd, 'queen', GLUED_FIVE));
  r = pick(['Dahme B1 C4 i2'], 9);
  check('pick: the reported "Dahme …" → three queens', batchIs(r.cmd, 'queen', [[0, 1], [3, 2], [1, 8]]));
}

console.log(failed === 0 ? '\nvoice-parse: all passed' : `\nvoice-parse: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
