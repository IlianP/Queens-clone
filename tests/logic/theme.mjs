// The theme preference in js/settings.js: what a stored value looks like on
// screen (effectiveTheme) and what the top-bar button does (nextTheme).
//
// The point of nextTheme is that the button is a flip of what the player SEES.
// A three-way auto → light → dark cycle would have a dead tap on a dark device
// (auto and dark look identical there), so the flip must always change the
// picture, and must land on 'auto' — not on a pin — when the picture it lands on
// is what the device would show anyway.
import { effectiveTheme, nextTheme, loadSettings, saveSettings, DEFAULTS, THEMES } from '../../js/settings.js';

let failed = 0;
function eq(got, want, msg) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${msg}${ok ? '' : ` — got ${got}, want ${want}`}`);
}

eq(DEFAULTS.theme, 'auto', 'a fresh install follows the device');
eq(THEMES.join(','), 'auto,light,dark', 'the three preferences');

// effectiveTheme
eq(effectiveTheme('auto', false), 'light', 'auto on a light device is light');
eq(effectiveTheme('auto', true), 'dark', 'auto on a dark device is dark');
eq(effectiveTheme('light', true), 'light', 'a pinned light beats a dark device');
eq(effectiveTheme('dark', false), 'dark', 'a pinned dark beats a light device');
eq(effectiveTheme('nonsense', true), 'dark', 'an unknown value falls back to the device');

// nextTheme — every (preference × device) pair
for (const systemDark of [false, true]) {
  const dev = systemDark ? 'dark' : 'light';
  for (const theme of THEMES) {
    const before = effectiveTheme(theme, systemDark);
    const next = nextTheme(theme, systemDark);
    const after = effectiveTheme(next, systemDark);
    eq(after === before, false, `[${dev} device] ${theme} → ${next}: the tap changes what you see`);
    eq(THEMES.includes(next), true, `[${dev} device] ${theme} → ${next}: a valid preference`);
    // Landing on what the device shows is 'auto', never a redundant pin.
    eq(next === after, after !== dev, `[${dev} device] ${theme} → ${next}: pins only when it differs from the device`);
  }
}
eq(nextTheme('auto', true), 'light', 'dark device, auto: tap pins light');
eq(nextTheme('light', true), 'auto', 'dark device, pinned light: tap returns to auto');
eq(nextTheme('auto', false), 'dark', 'light device, auto: tap pins dark');
eq(nextTheme('dark', false), 'auto', 'light device, pinned dark: tap returns to auto');

// Persistence: validated on load, so a hand-edited or old value cannot wedge it.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
};
eq(loadSettings().theme, 'auto', 'no stored settings → auto');
saveSettings({ ...DEFAULTS, theme: 'dark' });
eq(loadSettings().theme, 'dark', 'dark round-trips');
saveSettings({ ...DEFAULTS, theme: 'light' });
eq(loadSettings().theme, 'light', 'light round-trips');
store.set('queens-clone-settings', JSON.stringify({ size: 8 }));
eq(loadSettings().theme, 'auto', 'settings saved before the theme existed → auto');
store.set('queens-clone-settings', JSON.stringify({ theme: 'purple' }));
eq(loadSettings().theme, 'auto', 'an unknown stored value → auto');

console.log(failed ? `\ntheme: ${failed} FAILED` : '\ntheme: all passed');
process.exit(failed ? 1 : 0);
