// settings.js
// Persist only the user's preferences (language / size / difficulty / quick
// mode / last nickname) in localStorage. No game state is stored — a page reload starts
// fresh. Highscores live in their own key (see js/highscores.js); the nickname
// is kept here so the win screen can pre-fill it after every game.

const KEY = 'queens-clone-settings';

export const MIN_SIZE = 5;
// The largest board the game can build at all. Sizes above 12 are served from
// precomputed blocky pools (a live 13x13 takes ~15 s, so the cost is paid
// offline — see tools/generate-levels.mjs). Every size is offered on every
// screen; js/main.js only warns when cells get small. clampSize stays the
// absolute bound any stored value must respect.
export const MAX_SIZE = 14;
export const MAX_NICKNAME_LENGTH = 20;
export const DEFAULTS = {
  // '' = decide from the browser (see resolveLanguage in js/i18n.js). Only an
  // explicit pick is stored as a code, so a player who never chose keeps
  // following their browser instead of being frozen into one language.
  language: '',
  size: 8,
  difficulty: 'medium',
  quickMode: true,
  debug: false,
  debugExtended: false,
  introAnimation: true,
  nickname: '',
  sound: true,
  voice: false,
  voiceEdgeLabels: false,
  // A bare spoken coordinate cycles empty → queen → dot → empty instead of the
  // tap order (empty → dot → queen). Voice-only; a tap is never affected.
  voiceQueenFirst: false,
  // Ask the browser for ON-DEVICE recognition (where it offers it for German) and
  // hand it the grammar's key words as hints. On by default since it beat the
  // online recogniser in the owner's own testing; every failure — not offered,
  // pack not installable, download too slow, an error before anything was heard —
  // falls back by itself to the online recogniser, so it can only ever help.
  voiceLocal: true,
};

// Collapse whitespace and cap the length so a stored nickname is always a tidy
// single-line string (shared with the highscore entry sanitiser).
export function sanitizeNickname(name) {
  return String(name == null ? '' : name)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NICKNAME_LENGTH);
}

export function clampSize(n) {
  n = parseInt(n, 10);
  if (Number.isNaN(n)) return DEFAULTS.size;
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, n));
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const s = JSON.parse(raw);
    return {
      // Not validated against the pack list here: settings.js knows nothing
      // about i18n, and resolveLanguage() already falls back for an unknown or
      // dropped code.
      language: typeof s.language === 'string' ? s.language : DEFAULTS.language,
      size: clampSize(s.size),
      difficulty: ['easy', 'medium', 'hard'].includes(s.difficulty) ? s.difficulty : DEFAULTS.difficulty,
      quickMode: typeof s.quickMode === 'boolean' ? s.quickMode : DEFAULTS.quickMode,
      debug: typeof s.debug === 'boolean' ? s.debug : DEFAULTS.debug,
      debugExtended: typeof s.debugExtended === 'boolean' ? s.debugExtended : DEFAULTS.debugExtended,
      introAnimation:
        typeof s.introAnimation === 'boolean' ? s.introAnimation : DEFAULTS.introAnimation,
      nickname: sanitizeNickname(s.nickname),
      sound: typeof s.sound === 'boolean' ? s.sound : DEFAULTS.sound,
      voice: typeof s.voice === 'boolean' ? s.voice : DEFAULTS.voice,
      voiceEdgeLabels:
        typeof s.voiceEdgeLabels === 'boolean' ? s.voiceEdgeLabels : DEFAULTS.voiceEdgeLabels,
      voiceQueenFirst:
        typeof s.voiceQueenFirst === 'boolean' ? s.voiceQueenFirst : DEFAULTS.voiceQueenFirst,
      voiceLocal: typeof s.voiceLocal === 'boolean' ? s.voiceLocal : DEFAULTS.voiceLocal,
    };
  } catch (e) {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch (e) {
    /* storage unavailable (e.g. private mode) — settings just won't persist */
  }
}
