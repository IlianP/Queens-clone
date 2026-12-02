// The placeholder an unnamed score is SHOWN under ("Anonym", "Anonymous", …) is
// stored as an empty name when somebody types it in, so it never becomes one
// shared named player on the global list. Three places must agree on that list:
//
//   - every language pack's 'score.anonymous' (what a player sees, and so types),
//   - PLACEHOLDER_NAMES in js/highscores.js (local list + what the client sends),
//   - queens_clean_name() in docs/leaderboard-setup.sql (what the server stores,
//     also for an older client that sends the word unchanged).
//
// A new language whose placeholder is missing from either list would quietly
// merge everyone who types it — this fails instead.
import { readFileSync } from 'node:fs';
import { PLACEHOLDER_NAMES, isPlaceholderName, sanitizeName } from '../../js/highscores.js';
import { I18N_EN as en } from '../../js/i18n/en.js';
import { I18N_DE as de } from '../../js/i18n/de.js';
import { I18N_FR as fr } from '../../js/i18n/fr.js';
import { I18N_ES as es } from '../../js/i18n/es.js';
import { I18N_PT as pt } from '../../js/i18n/pt.js';
import { I18N_RU as ru } from '../../js/i18n/ru.js';

let failed = 0;
function check(name, ok) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}`);
  if (!ok) failed++;
}

const packs = { en, de, fr, es, pt, ru };
for (const [lang, pack] of Object.entries(packs)) {
  const word = pack['score.anonymous'];
  check(`${lang}: "${word}" is a placeholder name`, typeof word === 'string' && isPlaceholderName(word));
}

const sql = readFileSync(new URL('../../docs/leaderboard-setup.sql', import.meta.url), 'utf8');
const fn = sql.match(/function public\.queens_clean_name[\s\S]*?\$\$([\s\S]*?)\$\$/);
check('queens_clean_name() exists in the setup SQL', !!fn);
const listSrc = fn && fn[1].match(/in \(([^)]*)\)/);
const sqlList = listSrc ? [...listSrc[1].matchAll(/'([^']*)'/g)].map((m) => m[1]) : [];
const same = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
check(`SQL list equals PLACEHOLDER_NAMES (${sqlList.join(', ')})`, same(sqlList, PLACEHOLDER_NAMES));
check('every listed name is lower-case (both sides compare lower-cased)', PLACEHOLDER_NAMES.every((n) => n === n.toLowerCase()));
check('the three submit_score overloads all use queens_clean_name', (sql.match(/v_name := public\.queens_clean_name\(p_name\);/g) || []).length === 3);

// sanitizeName behaviour.
check('"Anonym" → empty', sanitizeName('Anonym') === '');
check('"  ANONYMOUS " → empty (case, blanks)', sanitizeName('  ANONYMOUS ') === '');
check('"Аноним" → empty', sanitizeName('Аноним') === '');
check('"Anonym2" stays a name', sanitizeName('Anonym2') === 'Anonym2');
check('"Anna" stays a name', sanitizeName('Anna') === 'Anna');
check('null → empty', sanitizeName(null) === '');

console.log(failed === 0 ? '\nplaceholder-names: all passed' : `\nplaceholder-names: ${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
