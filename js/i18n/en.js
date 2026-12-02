// i18n/en.js — English language pack, and the fallback every other pack is
// measured against (see I18N_FALLBACK in js/i18n.js).
//
// See js/i18n/de.js for the conventions all packs share: identical key sets,
// values are strings or functions of one params object, emoji stay untranslated.
//
// Bundle constraint (this file is concatenated into the classic-script Artifact
// bundle): no `import.meta`, and no top-level name collisions — hence the
// en-prefixed helper names.

// English plural: only 1 is singular.
const enPlural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// 1st, 2nd, 3rd, 4th … (11th/12th/13th are the exceptions).
const enOrdinal = (n) => {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  return `${n}${suffix}`;
};
// Percent typography is locale data, not a hand-typed space: English writes
// "88%", while German/French/Spanish write "88 %" — and with a NON-BREAKING
// space, so the sign can never wrap onto a line of its own. Intl/CLDR owns
// those rules, so the number is formatted rather than concatenated. Like the
// plural helper this is per-pack: a pack value must not depend on which
// language happens to be active, or the French sentence would come out with
// English spacing whenever `currentLang` is 'en' (which is exactly what
// tests/browser/i18n-layout.mjs measures). `style: 'percent'` scales by 100,
// hence the /100 — `percent` arrives as a whole number.
const enLocale = 'en-GB';
const enPercent = (n) =>
  new Intl.NumberFormat(enLocale, { style: 'percent', maximumFractionDigits: 0 }).format(Number(n) / 100);

// Age of a leaderboard entry ("vor 3 Tagen") and its exact date. Intl owns both
// wordings: relative time has its own irregulars per language ("gestern", not
// "vor 1 Tag"), and a date format is a locale convention, not a translation.
// `numeric: 'auto'` is what buys those irregulars; 'short' keeps a row narrow.
const enRelTime = new Intl.RelativeTimeFormat(enLocale, { numeric: 'auto', style: 'short' });
const enDateTime = new Intl.DateTimeFormat(enLocale, { dateStyle: 'medium', timeStyle: 'short' });

export const I18N_EN = {
  // ---------- meta ----------
  'lang.htmlLang': 'en',

  // ---------- top bar / actions ----------
  'ui.newGame': 'New game',
  'ui.leaderboard': 'Leaderboard',
  'ui.settings': 'Settings',
  'ui.board': 'Game board',
  'ui.check': '🔎 Check',
  'ui.check.title': ({ seconds }) =>
    `Each check adds ${seconds} seconds to your time – one second per row. Checking the same board again is free.`,
  'ui.hint': '💡 Hint',
  // The price tag on the hint button (bracketed, it trails a label) and the
  // pill that flies off it when a hint is actually charged (bare, it stands
  // alone). Two presentations, one number — both are handed the same hintPenalty(N), so
  // the label, the animation and the score cannot quote different figures.
  'ui.hint.cost': ({ seconds }) => `+${seconds}s`,
  'ui.hint.title': ({ seconds }) =>
    `A new hint adds ${seconds} seconds to your time – three seconds per row. Reopening the same hint is free.`,
  'ui.undo': '↶ Undo',
  'ui.reset': '🔄 Reset',
  'ui.debugCopy': '🐞 Copy debug',
  'ui.sound.mute': 'Mute sound',
  'ui.sound.unmute': 'Unmute sound',
  'ui.sound.on': 'Sound on',
  'ui.sound.off': 'Sound off',
  // Top-bar theme button: the accessible name says what a press does, the
  // tooltip how it is now (same split as the sound button).
  'ui.theme.toDark': 'Switch to dark mode',
  'ui.theme.toLight': 'Switch to light mode',
  'ui.theme.light': 'Light mode',
  'ui.theme.dark': 'Dark mode',

  // ---------- board messages ----------
  'msg.almost': 'Almost! There are still conflicts.',
  'check.errors': '✗ There are mistakes',
  'check.ok': '✓ No mistakes',

  // ---------- difficulty ----------
  'difficulty.easy': 'Easy',
  'difficulty.medium': 'Medium',
  'difficulty.hard': 'Hard',
  'bucket.label': ({ size, difficulty }) => `${size}×${size} · ${difficulty}`,

  // ---------- durations ----------
  'time.seconds': ({ seconds }) => `${seconds} s`,
  'time.minutes': ({ time }) => `${time} min`,

  // ---------- score lists ----------
  'score.empty': 'No entries yet – be the first!',
  'score.capNote': ({ perPlayer, hidden }) =>
    `${perPlayer === 1 ? 'Only each player’s best entry' : `At most ${enPlural(perPlayer, 'entry', 'entries')} per player`} · ${hidden} more hidden`,
  // ---------- player card (tap on a name in the global list) ----------
  'score.gamesAria': ({ n }) => enPlural(n, 'game', 'games'),
  'player.open': ({ name }) => `Statistics for ${name}`,
  'player.dialog': 'Player statistics',
  'player.close': 'Close',
  'player.loading': 'Loading statistics …',
  'player.unreachable': 'Statistics are not available right now.',
  'player.place': ({ rank, total }) => `Rank ${rank} of ${enPlural(total, 'player', 'players')}`,
  'player.games': 'Games',
  'player.gamesTotal': ({ n }) => `${n} in total`,
  'player.gamesOnlyHere': 'only this board',
  'player.best': 'Best',
  'player.bestHere': 'on this board',
  'player.typical': 'Typical',
  'player.typicalSub': 'median',
  'player.typicalFew': 'from 3 games',
  'player.typicalMark': ({ time }) => `typical ${time}`,
  'player.faster': '← faster',
  'player.slower': 'slower →',
  'player.slowerOver': ({ n }) => `+${n} slower →`,
  'player.stripRecent': ({ n }) => `The last ${n} games`,
  'player.stripAria': ({ n }) => `Times of all ${n} games`,
  'player.few': ({ n }) => (n === 1 ? 'One game on this board so far.' : `${n} games on this board so far.`),
  'player.last': ({ ago }) => `Last played ${ago}`,
  'player.boards': ({ n }) => `plays on ${n} boards`,
  'score.anonymous': 'Anonymous',
  'score.you': 'You',
  // `unit` arrives as an Intl unit kind ('day', 'month', …), never as a word —
  // the fallback only catches a caller passing something else entirely.
  'score.age': ({ value, unit }) => enRelTime.format(-value, typeof unit === 'string' ? unit : 'day'),
  'score.rowDate': ({ at }) => `Submitted: ${enDateTime.format(new Date(at))}`,
  'score.rowTitle': ({ time, hints, mistakes, penalty, checks, checkPenalty }) =>
    `Playing time ${time} · ${enPlural(hints, 'hint', 'hints')}${hints ? ` (+${penalty})` : ''}${checks ? ` · ${enPlural(checks, 'check', 'checks')} (+${checkPenalty})` : ''} · ${enPlural(mistakes, 'mistake', 'mistakes')}`,

  // ---------- win card ----------
  'win.title': '🎉 Solved!',
  'win.viewBoard': 'View solved board',
  'win.tab.local': 'Mine',
  'win.tab.localAria': 'Leaderboard on this device',
  'win.tab.global': 'Global 🌐',
  'win.tab.period': ({ days }) => `${days} days`,
  'win.tab.periodAria': ({ days }) => `Leaderboard for the last ${days} days`,
  'win.nickname.placeholder': 'Your name',
  'win.nickname.aria': 'Your name for the leaderboard',
  'win.submit': 'Submit',
  'win.save': 'Save',
  'win.retry': 'Try again',
  'win.newGame': 'New game',
  'win.settings': '⚙ Settings',
  'win.debugCopy': '📋 Copy debug state',
  'win.breakdown': ({ time, hints, mistakes, penalty, checks, checkPenalty }) =>
    `Playing time ${time} · ${enPlural(hints, 'hint', 'hints')}${hints ? ` (+${penalty})` : ''}${checks ? ` · ${enPlural(checks, 'check', 'checks')} (+${checkPenalty})` : ''} · ${enPlural(mistakes, 'mistake', 'mistakes')}`,

  // Relative feedback on the fresh solve (personal, offline, before any submit).
  'tut.welcome.title': 'New to Queens?',
  'tut.welcome.text': 'A one-minute tutorial shows you the rules and how to play – on a small practice board.',
  'tut.welcome.start': 'Start tutorial',
  'tut.welcome.skip': 'I know the game – just play',
  'tut.exit': 'Exit',
  'tut.next': 'Next',
  'tut.progress': ({ n, total }) => `Step ${n} of ${total}`,
  'tut.goal.title': 'The goal',
  'tut.goal.text': 'Place 5 queens 👑: exactly one in every row, every column and every colour region. And two queens may never touch – not even diagonally.',
  'tut.first.title': 'Your first queen',
  'tut.first.text': 'This colour region is a single cell – so its queen has to stand right here. Tap it twice: once for a dot, twice for a queen.',
  'tut.first.dot': 'Good – that’s a dot. Tap once more and the dot becomes a queen.',
  'tut.block.title': 'Blocked cells',
  'tut.block.text': ({ done, total }) =>
    `The queen blocks its row, its column and every neighbouring cell (hatched). Mark all of them with one tap each – a dot means “no queen here”. Swiping marks several at once. (${done}/${total})`,
  'tut.second.title': 'Only one cell left',
  'tut.second.text': 'Everything else in this colour region is blocked – so the queen must go on the glowing cell. Tap it twice.',
  'tut.free.title': 'Your turn!',
  'tut.free.text': 'Find the last 3 queens. Each tap cycles: empty → dot → queen → empty. Red means a rule is broken. Stuck? 💡 Hint helps.',
  'tut.free.ok': 'Let’s go',
  'tut.done.title': '🎉 Done!',
  'tut.done.text': 'You know all the rules now. In a real game, quick mode places the dots on blocked cells for you. Pick board size and difficulty in ⚙ Settings.',
  'tut.done.play': 'Start first game',
  'tut.nudge': 'Tap a glowing cell.',
  'tut.nudge.goal': 'Read the rules, then tap “Next”.',
  'settings.tutorial.label': 'How to play',
  'settings.tutorial.hint': 'A guided practice board, about 1 minute.',
  'settings.tutorial.button': 'Tutorial',
  'win.tip.first': 'Well played – your first win! 👏 Fancy a challenge? In ⚙ Settings you can pick a harder difficulty or a bigger board.',
  'win.tip.again': 'Nicely done! Tip: in ⚙ Settings you can switch to a harder difficulty or a bigger board.',
  'win.personal.first': ({ bucket }) => `Your first game at ${bucket} – from now on there's something to beat.`,
  'win.personal.best': '🏆 New best time!',
  'win.personal.bestDetail': ({ delta, bucket }) => `${delta} faster than your previous record · ${bucket}`,
  'win.personal.rank': ({ rank, total }) => `Your ${enOrdinal(rank)}-best of ${total} games`,
  'win.personal.percentile': ({ percent, total, capped }) =>
    `Better than ${enPercent(percent)} of your ${capped ? `last ${total}` : total} games`,
  'win.personal.detail': ({ bucket, toBest }) => `${bucket} · ${toBest}`,
  'win.personal.detailRank': ({ rank, total, bucket, toBest }) =>
    `Rank ${rank} of ${total} · ${bucket} · ${toBest}`,
  // The same comparison over a rolling window: how the solve stacks up against
  // current form, not against a record that may be a year old.
  'win.personal.recentBest': ({ days }) => `🔥 Your best time in ${days} days`,
  'win.personal.recentPercentile': ({ percent, total, days }) =>
    `Last ${days} days: better than ${enPercent(percent)} of ${enPlural(total, 'game', 'games')}`,
  'win.personal.recentRank': ({ rank, total, days }) => `Last ${days} days: rank ${rank} of ${total}`,
  'win.personal.toBest.equal': 'level with your best time',
  'win.personal.toBest.delta': ({ delta }) => `+${delta} off your best time`,

  // ---------- global leaderboard ----------
  'global.loading': 'Loading global leaderboard …',
  'global.unreachable': 'Global leaderboard unreachable.',
  'global.notSubmitted': 'Not submitted yet – “Submit” adds you here.',
  'submit.savedLocal': 'Saved locally ✓',
  'submit.sending': 'Sending to the global leaderboard …',
  'submit.retrying': ({ attempt, total }) => `Retrying … (${attempt}/${total})`,
  'submit.done': ({ rank, total }) => `Submitted: rank ${rank} of ${total} 🌐`,
  'submit.donePercentile': ({ rank, total, percent }) =>
    `Submitted: rank ${rank} of ${total} – better than ${enPercent(percent)} of all entries 🌐`,
  'submit.donePlayers': ({ rank, total }) =>
    `Submitted: rank ${rank} of ${enPlural(total, 'player', 'players')} 🌐`,
  'submit.donePlayersPercentile': ({ rank, total, percent }) =>
    `Submitted: rank ${rank} of ${enPlural(total, 'player', 'players')} – better than ${enPercent(percent)} of them 🌐`,
  'submit.donePlayersNotBest': ({ rank, total }) =>
    `Submitted 🌐 Not a personal best – your best still holds rank ${rank} of ${enPlural(total, 'player', 'players')}.`,
  'submit.unreachable': 'Global leaderboard unreachable – saved locally ✓. Try again?',
  'submit.rejectedSaved': ({ text }) => `${text} – saved locally ✓`,
  'submit.reject.implausibleTime': 'Rejected globally: time judged impossible',
  'submit.reject.badCounters': 'Rejected globally: hint/mistake count outside the allowed range',
  'submit.reject.badSize': 'Rejected globally: board size not allowed',
  'submit.reject.badDifficulty': 'Rejected globally: difficulty not allowed',
  'submit.reject.rateLimited': 'Too many entries in a short time – try again in a minute',
  'submit.reject.unknown': ({ reason }) => `Rejected globally (“${reason}”)`,
  'submit.reject.generic': 'Rejected globally',

  // ---------- settings ----------
  'settings.title': 'Settings',
  'settings.size': 'Board size',
  'settings.difficulty': 'Difficulty',
  'settings.difficulty.hardOnly': 'From board size 12 up, only hard puzzles are possible.',
  'settings.size.tight': ({ px }) =>
    `A cell would be only about ${px} px on this screen – it plays more comfortably on a larger device.`,
  'settings.language.label': 'Language',
  'settings.language.auto': 'Automatic (browser)',
  'settings.language.hint':
    'Switching the language reloads the game – a game in progress is lost.',
  'settings.language.confirm':
    'Switch language now? The game reloads and the game in progress is lost.',
  'settings.quick.label': 'Quick mode',
  'settings.quick.hint':
    'Placing a queen automatically dots its row, column, colour region and the neighbouring cells.',
  'settings.intro.label': 'Intro animation',
  'settings.intro.hint':
    'While a puzzle is generated the colour regions spread out in an animation as the board rotates – it fills the wait on large boards.',
  'settings.sound.label': 'Sound',
  'settings.sound.hint':
    'Short, discreet sound effects for placing a queen, dotting, hints and solving. Can also be muted directly via the speaker icon at the top.',
  'settings.voice.label': 'Voice control (beta)',
  'settings.voice.hint':
    'Steer the game with your voice (Chrome/Edge, microphone required). The ⓘ in the voice panel explains every command.',
  'settings.voice.unsupported': ' Note: not available in this browser.',
  'settings.voice.germanOnly':
    ' Voice commands are German only for now – set the language to Deutsch to use them.',
  'settings.moreOptions': 'More options',
  'settings.voiceEdge.label': 'Large coordinates along the edge',
  'settings.voiceEdge.hint':
    'Shows the column letters and row numbers large along the edge of the board – like a chessboard – instead of small in each cell’s corner.',
  'settings.voiceQueenFirst.label': 'Coordinate places a queen first',
  'settings.voiceQueenFirst.hint':
    'Saying just a coordinate (“C4”) cycles queen → dot → empty instead of dot → queen → empty. Tapping a cell stays as it is.',
  'settings.voiceLocal.label': 'On-device recognition',
  'settings.voiceLocal.hint':
    'Recognises speech on this device when the browser offers it, and gives it the command words as hints. May need a one-off language download; if anything goes wrong the app switches to online recognition by itself. The voice panel shows what is active.',
  'settings.debug.label': 'Debug mode',
  'settings.debug.hint':
    'Shows a button that copies everything about the current board (including the hint) to the clipboard – useful when reporting a problem.',
  'settings.debugExt.label': 'Extended debug mode',
  'settings.debugExt.hint':
    'Records the last 10 moves (including the voice transcript) and what each “Undo” removed. This log is included in “Copy debug” – useful when reporting voice-mode problems.',
  'settings.note': 'Changes to size or difficulty apply to the next new game.',
  'settings.apply': 'Apply & new game',
  'settings.close': 'Close',

  // ---------- share / QR dialog ----------
  'qr.button': 'Share game & project info',
  'qr.title': 'Share game',
  'qr.hint':
    'Point a phone camera at the code – the game opens straight in the browser, nothing to install.',
  'qr.alt': 'QR code for the game’s web address',
  'qr.repoHint':
    'Curious how it works, or have an idea? The project is open source on GitHub – issues and pull requests are welcome.',

  // ---------- leaderboard modal ----------
  'lb.title': '🏆 Leaderboard',

  // ---------- hint card chrome ----------
  'hintcard.apply': 'Apply',
  'hintcard.close': 'Close',
  'legend.reason': 'reason',
  'legend.target': 'place here',
  'legend.x': 'ruled out',

  // ---------- debug ----------
  'debug.copied': '✓ Copied',
  'debug.copyFailed': 'Copy failed',
  'debug.copiedSuffix': ' (debug copied 📋)',

  // ---------- party mode ----------
  'party.kicker': 'Achievement unlocked',
  'party.title': 'Party mode',
  'party.text':
    'You really did dot <strong>every single cell</strong> – not one queen far and wide. Absolute chaos. We are deeply impressed. 🎉',
  'party.close': 'End party',

  // ---------- hints (js/hint.js) ----------
  'hint.unit.region': 'colour region',
  'hint.unit.row': 'row',
  'hint.unit.col': 'column',

  'hint.apply.placeQueen': 'Place queen',
  'hint.apply.markCell': 'Mark cell',
  'hint.apply.markCells': 'Mark cells',
  'hint.apply.removeQueen': 'Remove queen',
  'hint.apply.removeMark': 'Remove mark',

  'hint.place.title': ({ unit }) => `Only one cell left in the ${unit}`,
  'hint.place.text': ({ unit }) =>
    `This is the only cell still free in that ${unit} – every other one is ruled out. The queen has to go here.`,

  'hint.confine.colorRow.title': 'Colour fixes the row',
  'hint.confine.colorRow.text':
    'Every possible cell of this colour lies in one row. So that row’s queen belongs to this colour – the remaining cells of the row are ruled out.',
  'hint.confine.colorCol.title': 'Colour fixes the column',
  'hint.confine.colorCol.text':
    'Every possible cell of this colour lies in one column. So that column’s queen belongs to this colour – the remaining cells of the column are ruled out.',
  'hint.confine.rowColor.title': 'Row fixes the colour',
  'hint.confine.rowColor.text':
    'Only cells of a single colour are still possible in this row. So that colour’s queen lies in this row – its cells in other rows are ruled out.',
  'hint.confine.colColor.title': 'Column fixes the colour',
  'hint.confine.colColor.text':
    'Only cells of a single colour are still possible in this column. So that colour’s queen lies in this column – its cells in other columns are ruled out.',

  'hint.deadEnd.title': ({ unit }) => `Would block a ${unit}`,
  'hint.deadEnd.text': ({ unit, many }) =>
    `A queen on ${many ? 'any of these cells' : 'this cell'} would rule out every remaining free cell of that ${unit} (same row, column, colour or directly adjacent). But since that ${unit} needs a queen, ${many ? 'these cells are out' : 'this cell is out'}.`,

  'hint.crowd.rowsRegions.title': ({ k }) => `${k} colours fit into only ${k} rows`,
  'hint.crowd.rowsRegions.text': ({ k }) =>
    `The ${k} highlighted rows contain only ${k} colours. Those ${k} colours must therefore go into exactly these rows – the same colours are ruled out in every other row (hatched).`,
  'hint.crowd.colsRegions.title': ({ k }) => `${k} colours fit into only ${k} columns`,
  'hint.crowd.colsRegions.text': ({ k }) =>
    `The ${k} highlighted columns contain only ${k} colours. Those ${k} colours must therefore go into exactly these columns – the same colours are ruled out in every other column (hatched).`,
  'hint.crowd.regionsRows.title': ({ k }) => `${k} colours occupy ${k} rows`,
  'hint.crowd.regionsRows.text': ({ k }) =>
    `The ${k} highlighted colours fit into only ${k} rows. Those rows therefore belong to these colours – other colours are ruled out in these rows (hatched).`,
  'hint.crowd.regionsCols.title': ({ k }) => `${k} colours occupy ${k} columns`,
  'hint.crowd.regionsCols.text': ({ k }) =>
    `The ${k} highlighted colours fit into only ${k} columns. Those columns therefore belong to these colours – other colours are ruled out in these columns (hatched).`,

  'hint.mistake.queen.title': 'This queen doesn’t fit',
  'hint.mistake.queen.text':
    'This queen cannot be part of the solution. Take it back and try a different spot.',
  'hint.markedSolution.place.title': 'The queen belongs here',
  'hint.markedSolution.place.text': ({ unit }) =>
    `This cell is dotted as ruled out – yet it is the only cell still free in its ${unit}. Remove the dot and place the queen here.`,
  'hint.markedSolution.mistake.title': 'A queen belongs here',
  'hint.markedSolution.mistake.text':
    'This cell is dotted as ruled out even though a queen has to go here. Remove the dot.',

  'hint.solved.title': 'All solved',
  'hint.solved.text': 'Every queen is in the right place – well done!',
  'hint.reveal.title': 'Next queen',
  'hint.reveal.text': 'The next queen belongs here.',
  'hint.none.title': 'No hint',
  'hint.none.text': 'No simple hint is available right now.',
};
