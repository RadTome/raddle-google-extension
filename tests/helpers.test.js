import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  addDays,
  analyzeClueLength,
  computeStats,
  computeStreak,
  explainClue,
  findRevealedClueKey,
  formatDuration,
  getStreakStatus,
  nextReminderTime,
  parsePuzzleDate,
  parseRungLength,
  pickRaddleTab,
  primaryTabLabel,
  puzzleUrl,
  reconcileClues,
  sortCluesForDisplay,
  stableClueKey
} from '../shared/helpers.js';

test('parseRungLength reads the number from a placeholder', () => {
  assert.equal(parseRungLength('◼️◼️◼️◼️ (4)'), 4);
  assert.equal(parseRungLength('◻️◻️◻️◻️◻️◻️◻️◻️◻️ (9)'), 9);
  assert.equal(parseRungLength(''), null);
});

test('parsePuzzleDate prefers the URL and falls back to the header', () => {
  assert.equal(parsePuzzleDate('https://raddle.quest/2026/11/22', 'Sun, November 22, 2026'), '2026-11-22');
  assert.equal(parsePuzzleDate('https://raddle.quest/', 'Sun, November 22, 2026'), '2026-11-22');
  assert.equal(parsePuzzleDate('https://raddle.quest/', 'garbage'), null);
});

test('stableClueKey normalizes whitespace', () => {
  assert.equal(stableClueKey('  Add a letter to\n the front of ^  '), 'Add a letter to the front of ^');
});

test('formatDuration covers seconds and hours', () => {
  assert.equal(formatDuration(65_000), '01:05');
  assert.equal(formatDuration(3_725_000), '1h 02m');
});

test('addDays and computeStreak handle day boundaries', () => {
  const now = new Date(2026, 10, 22);
  assert.equal(addDays('2026-11-22', -1), '2026-11-21');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(computeStreak(['2026-11-22', '2026-11-21', '2026-11-20'], now), 3);
  assert.equal(computeStreak(['2026-11-21', '2026-11-20'], now), 2);
  assert.equal(computeStreak(['2026-11-19'], now), 0);
});

test('computeStats aggregates completed puzzles', () => {
  const data = {
    puzzles: {
      a: {
        date: '2026-11-22', completed: true, startedAt: 1000, completedAt: 61000,
        hintClicks: 0, rungs: { 1: { note: 'idea' } }, clues: { x: { status: 'candidate' } }
      },
      b: {
        date: '2026-11-21', completed: true, startedAt: 1000, completedAt: 121000,
        hintClicks: 2, rungs: {}, clues: {}
      },
      c: { date: '2026-11-20', completed: false, rungs: {}, clues: {} }
    }
  };
  const stats = computeStats(data, new Date(2026, 10, 22));
  assert.equal(stats.completed, 2);
  assert.equal(stats.streak, 2);
  assert.equal(stats.averageMs, 90000);
  assert.equal(stats.hintFree, 1);
  assert.equal(stats.notes, 2);
});

test('nextReminderTime rolls to tomorrow when the time has passed', () => {
  const result = nextReminderTime('20:00', new Date(2026, 10, 22, 21, 0, 0));
  assert.equal(new Date(result).getDate(), 23);
});

test('puzzleUrl builds a date permalink', () => {
  assert.equal(puzzleUrl('2026-11-22'), 'https://raddle.quest/2026/11/22');
});

test('primaryTabLabel shows Today for today and Play for archive puzzles', () => {
  const now = new Date(2026, 10, 28, 15, 0);
  assert.equal(primaryTabLabel(null, now), 'Today');
  assert.equal(primaryTabLabel({ date: '2026-11-28' }, now), 'Today');
  assert.equal(primaryTabLabel({ date: '2026-11-27' }, now), 'Play');
  assert.equal(
    primaryTabLabel({ date: null, url: 'https://raddle.quest/2026/11/27/' }, now),
    'Play'
  );
  assert.equal(primaryTabLabel({ date: null, url: 'https://raddle.quest/' }, now), 'Today');
});

test('pickRaddleTab prefers a tab in the requested window and matches pendingUrl', () => {
  const tabs = [
    { id: 1, windowId: 10, url: 'https://example.com/' },
    { id: 2, windowId: 11, url: 'https://raddle.quest/2026/11/21' },
    { id: 3, windowId: 10, url: 'https://raddle.quest/' },
    { id: 4, windowId: 12, url: '', pendingUrl: 'https://raddle.quest/' }
  ];
  assert.equal(pickRaddleTab(tabs, 10).id, 3);
  assert.equal(pickRaddleTab(tabs, 12).id, 4);
  assert.equal(pickRaddleTab(tabs, 99).id, 2);
  assert.equal(pickRaddleTab([tabs[0]], 10), null);
});

test('streak alerts are opt-in by default', () => {
  assert.equal(DEFAULT_SETTINGS.streakAlertsEnabled, false);
  assert.equal(DEFAULT_SETTINGS.lengthFilterEnabled, true);
  assert.equal(DEFAULT_SETTINGS.clueExplanationsEnabled, true);
  assert.equal(DEFAULT_SETTINGS.rungNotesOpen, false);
  assert.equal(DEFAULT_SETTINGS.celebrationsEnabled, true);
});

test('explainClue decodes sound notation and common transformations', () => {
  const sound = explainClue('Append a /d/ sound to RAY to get a sudden attack');
  assert.equal(sound.label, 'Sound notation');
  assert.match(sound.text, /sound, not the letter/);

  assert.equal(explainClue('Change one letter in FOUND to pursue').label, 'Swap one letter');
  assert.equal(
    explainClue('Double a letter in WINE and reverse it to get a mammal').label,
    'Double & reverse'
  );
  assert.equal(explainClue('Anagram BLACK to get a first name').label, 'Anagram');
  assert.equal(
    explainClue('Add an I to JUST and anagram to get a number').label,
    'Add then anagram'
  );
  assert.equal(explainClue('Drop the S from JUST and anagram').label, 'Drop then anagram');
  assert.equal(
    explainClue('Shift each letter of GLADLY back one space in the alphabet to get a preposition').label,
    'Alphabet shift'
  );
  assert.equal(explainClue('A beam of LONELIEST'), null);
});

test('analyzeClueLength rules out impossible transformations', () => {
  const change = analyzeClueLength('Change one letter in LONELIEST to pursue', 'LONELIEST', 4);
  assert.equal(change.fits, false);
  assert.equal(change.reason, '9 letters');

  const addNamedAndAnagram = analyzeClueLength(
    'Add an I to JUST and anagram to get a number',
    'JUST',
    4
  );
  assert.equal(addNamedAndAnagram.fits, false);
  assert.equal(addNamedAndAnagram.reason, '5 letters');

  const addNamedFits = analyzeClueLength(
    'Add an I to STYX and anagram to get a number',
    'STYX',
    5
  );
  assert.equal(addNamedFits.fits, true);
  assert.equal(addNamedFits.reason, '5 letters');

  const addQuoted = analyzeClueLength("Append 'S' to JUST to get plural", 'JUST', 4);
  assert.equal(addQuoted.fits, false);
  assert.equal(addQuoted.reason, '5 letters');

  const dropNamed = analyzeClueLength('Drop the S from JUST and anagram', 'JUST', 4);
  assert.equal(dropNamed.fits, false);
  assert.equal(dropNamed.reason, '3 letters');

  const repeatNamed = analyzeClueLength('Double the T in JUST', 'JUST', 4);
  assert.equal(repeatNamed.fits, false);
  assert.equal(repeatNamed.reason, '5 letters');

  const shiftAlphabet = analyzeClueLength(
    'Shift each letter of GLADLY back one space in the alphabet to get a preposition',
    'GLADLY',
    5
  );
  assert.equal(shiftAlphabet.fits, false);
  assert.equal(shiftAlphabet.reason, '6 letters');

  const shiftAlphabetFits = analyzeClueLength(
    'Shift each letter of BCPVU back one space in the alphabet to get a preposition',
    'BCPVU',
    5
  );
  assert.equal(shiftAlphabetFits.fits, true);
  assert.equal(shiftAlphabetFits.reason, '5 letters');

  const moveFirstLetter = analyzeClueLength(
    'Move the first letter of GLADLY to the end',
    'GLADLY',
    5
  );
  assert.equal(moveFirstLetter.fits, false);
  assert.equal(moveFirstLetter.reason, '6 letters');

  const reversed = analyzeClueLength('Reverse JUST to have existed', 'JUST', 5);
  assert.equal(reversed.fits, false);
  assert.equal(reversed.reason, '4 letters');

  const reversedFit = analyzeClueLength('Reverse DEVIL to have existed', 'DEVIL', 5);
  assert.equal(reversedFit.fits, true);
  assert.equal(reversedFit.reason, '5 letters');

  const reversedVerbWord = analyzeClueLength('Reverse PUT to have existed', 'PUT', 3);
  assert.equal(reversedVerbWord.fits, true);
  assert.equal(reversedVerbWord.reason, '3 letters');

  const antonymReverse = analyzeClueLength('The reverse of JUST', 'JUST', 5);
  assert.equal(antonymReverse.fits, null);

  const changeToWordShort = analyzeClueLength(
    'Change the last letter in RIVER to an insect to become nice',
    'RIVER',
    4
  );
  assert.equal(changeToWordShort.fits, false);
  assert.equal(changeToWordShort.reason, 'at least 6 letters');

  const changeToWordSame = analyzeClueLength(
    'Change the last letter in RIVER to an insect to become nice',
    'RIVER',
    5
  );
  assert.equal(changeToWordSame.fits, false);

  const changeToWordOneLonger = analyzeClueLength(
    'Change the last letter in MAGIC to an insect to become nice',
    'MAGIC',
    6
  );
  assert.equal(changeToWordOneLonger.fits, null);

  const changeToWordLonger = analyzeClueLength(
    'Change the last letter in PLEASE to an insect to become nice',
    'PLEASE',
    8
  );
  assert.equal(changeToWordLonger.fits, null);

  const changeTwoToWord = analyzeClueLength(
    'Change the last two letters in RIVER to an insect',
    'RIVER',
    4
  );
  assert.equal(changeTwoToWord.fits, null);

  const soundClue = analyzeClueLength('Append a /d/ sound to RAY to get a sudden attack', 'RAY', 4);
  assert.equal(soundClue.fits, null);

  const multiAdd = analyzeClueLength('Add an I and a T to JUST', 'JUST', 4);
  assert.equal(multiAdd.fits, null);

  const mixedOps = analyzeClueLength('Drop the J from JUST and add an R', 'JUST', 5);
  assert.equal(mixedOps.fits, null);

  const insert = analyzeClueLength('Insert a letter into SCRABBLE to get a fish', 'SCRABBLE', 7);
  assert.equal(insert.fits, false);
  assert.equal(insert.reason, '9 letters');

  const drop = analyzeClueLength('Drop the first letter from SCRABBLE and anagram', 'SCRABBLE', 8);
  assert.equal(drop.fits, false);

  const doubled = analyzeClueLength('Double a letter in WINE and reverse it to get a mammal', 'WINE', 3);
  assert.equal(doubled.fits, false);
  assert.equal(doubled.reason, '5 letters');

  const possible = analyzeClueLength('Change one letter in BLACK to get a hurry', 'BLACK', 5);
  assert.equal(possible.fits, true);

  const unknown = analyzeClueLength('A beam of LONELIEST', 'LONELIEST', 4);
  assert.equal(unknown.fits, null);
});

test('analyzeClueLength handles counted multi-letter additions and drops', () => {
  const dropMiddleTwo = analyzeClueLength(
    'Drop the middle two letters of LANTERN to become sincere',
    'LANTERN',
    6
  );
  assert.equal(dropMiddleTwo.fits, false);
  assert.equal(dropMiddleTwo.reason, '5 letters');

  const dropMiddleTwoFits = analyzeClueLength(
    'Drop the middle two letters of LANTERN to become sincere',
    'LANTERN',
    5
  );
  assert.equal(dropMiddleTwoFits.fits, true);
  assert.equal(dropMiddleTwoFits.reason, '5 letters');

  const removeTwoMiddle = analyzeClueLength(
    'Remove the two middle letters from LANTERN',
    'LANTERN',
    6
  );
  assert.equal(removeTwoMiddle.fits, false);
  assert.equal(removeTwoMiddle.reason, '5 letters');

  const dropThreeDigits = analyzeClueLength(
    'Drop the first 3 letters from LANTERN',
    'LANTERN',
    5
  );
  assert.equal(dropThreeDigits.fits, false);
  assert.equal(dropThreeDigits.reason, '4 letters');

  const dropFirstAndLastPlural = analyzeClueLength(
    'Drop the first and last letters of LANTERN',
    'LANTERN',
    6
  );
  assert.equal(dropFirstAndLastPlural.fits, false);
  assert.equal(dropFirstAndLastPlural.reason, '5 letters');

  const dropFirstAndLastSingular = analyzeClueLength(
    'Drop the first and last letter of LANTERN',
    'LANTERN',
    6
  );
  assert.equal(dropFirstAndLastSingular.fits, false);
  assert.equal(dropFirstAndLastSingular.reason, '5 letters');

  const addTwo = analyzeClueLength('Add two letters to FISH to get a bird', 'FISH', 5);
  assert.equal(addTwo.fits, false);
  assert.equal(addTwo.reason, '6 letters');

  const addTwoFits = analyzeClueLength('Add two letters to FISH to get a bird', 'FISH', 6);
  assert.equal(addTwoFits.fits, true);
  assert.equal(addTwoFits.reason, '6 letters');

  const uncountedPlural = analyzeClueLength(
    'Drop the middle letters from LANTERN to get off-course',
    'LANTERN',
    6
  );
  assert.equal(uncountedPlural.fits, null);

  const underflow = analyzeClueLength('Drop the last three letters of AT', 'AT', 4);
  assert.equal(underflow.fits, false);
  assert.equal(underflow.reason, 'fewer than 1 letter');
});

test('getStreakStatus reports an at-risk streak before today is solved', () => {
  const now = new Date(2026, 10, 22);
  const data = {
    puzzles: {
      a: { date: '2026-11-21', completed: true },
      b: { date: '2026-11-20', completed: true }
    }
  };
  const atRisk = getStreakStatus(data, now);
  assert.equal(atRisk.today, '2026-11-22');
  assert.equal(atRisk.streak, 2);
  assert.equal(atRisk.playedToday, false);

  const safe = getStreakStatus(
    { puzzles: { ...data.puzzles, c: { date: '2026-11-22', completed: true } } },
    now
  );
  assert.equal(safe.streak, 3);
  assert.equal(safe.playedToday, true);
});

test('reconcileClues resets unsolved marks but keeps used clues on rung advance', () => {
  const existing = {
    'maybe-key': { text: 'Maybe clue', status: 'candidate' },
    'ruled-key': { text: 'Ruled clue', status: 'ruled' },
    'used-key': { text: 'Used clue', status: 'used', pinned: true, answer: 'BLACK' },
    'manual-used-key': { text: 'Manually used clue', status: 'used' }
  };
  const current = [
    { key: 'maybe-key', text: 'Maybe clue', currentWord: 'BLACK' },
    { key: 'ruled-key', text: 'Ruled clue', currentWord: 'BLACK' },
    { key: 'manual-used-key', text: 'Manually used clue', currentWord: 'BLACK' }
  ];

  const reset = reconcileClues({ existing, current, activeChanged: true });
  assert.equal(reset['maybe-key'].status, 'none');
  assert.equal(reset['ruled-key'].status, 'none');
  assert.equal(reset['used-key'].status, 'used');
  assert.equal(reset['used-key'].answer, 'BLACK');
  assert.equal(reset['manual-used-key'].status, 'none');
});

test('reconcileClues keeps the last known word when a hint masks it', () => {
  const existing = {
    'right-key': { text: 'Change one letter in NO to get a fish', currentWord: 'NO', status: 'candidate' },
    'wrong-key': { text: 'Add a letter to NO to get a hit', currentWord: 'NO', status: 'ruled' }
  };
  const current = [
    { key: 'right-key', text: 'Change one letter in   to get a fish', currentWord: '', faded: false, masked: false },
    { key: 'wrong-key', text: 'Add a letter to   to get a hit', currentWord: '', faded: true, masked: true }
  ];

  const result = reconcileClues({ existing, current });
  assert.equal(result['right-key'].currentWord, 'NO');
  assert.equal(result['right-key'].status, 'candidate');
  assert.equal(result['wrong-key'].currentWord, 'NO');
  assert.equal(result['wrong-key'].status, 'ruled');
  assert.equal(
    analyzeClueLength(result['wrong-key'].text, result['wrong-key'].currentWord, 6).fits,
    false,
    'the length filter still judges a masked clue'
  );
  assert.equal(findRevealedClueKey(result), 'right-key');
});

test('findRevealedClueKey needs a hint to have actually been revealed', () => {
  const noHint = {
    a: { currentWord: 'NO', faded: false, masked: false },
    b: { currentWord: 'NO', faded: false, masked: false }
  };
  assert.equal(findRevealedClueKey(noHint), null);

  const allMasked = {
    a: { currentWord: 'NO', faded: true, masked: true },
    b: { currentWord: 'NO', faded: true, masked: true }
  };
  assert.equal(findRevealedClueKey(allMasked), null);
});

test('reconcileClues pins a vanished clue as USED with the solved answer', () => {
  const result = reconcileClues({
    existing: { 'solved-key': { text: 'Change one letter in ^ to get a hurry', status: 'none' } },
    current: [{ key: 'next-key', text: 'Another ^ clue', currentWord: 'WHITE' }],
    vanishedKeys: ['solved-key'],
    solvedAnswers: ['FLURRY'],
    activeChanged: true
  });

  assert.equal(result['solved-key'].status, 'used');
  assert.equal(result['solved-key'].pinned, true);
  assert.equal(result['solved-key'].answer, 'FLURRY');
  assert.equal(result['solved-key'].text, 'Change one letter in ^ to get a hurry');
  assert.equal(result['next-key'].status, 'none');
});

test('reconcileClues drops a duplicate pending copy of a pinned clue', () => {
  const existing = {
    pinned: { text: 'Drop the middle letters from ^ to get off-course → LOST', status: 'used', pinned: true, answer: 'LOST' }
  };
  const current = [
    { key: 'duplicate', text: 'Drop the middle letters from ^ to get off-course', currentWord: 'LOST' }
  ];

  const result = reconcileClues({ existing, current });
  assert.equal(result.duplicate, undefined);
  assert.equal(result.pinned.status, 'used');
});

test('reconcileClues cleans rewritten duplicates when the puzzle is completed', () => {
  const existing = {
    pinned: { text: 'LOST and ____ → FOUND', status: 'used', pinned: true, answer: 'FOUND' }
  };
  const current = [
    { key: 'duplicate', text: 'LOST and FOUND', currentWord: 'LOST' },
    { key: 'last', text: 'Change the vowel sound in RAID to get a thoroughfare → ROAD', currentWord: 'RAID' }
  ];

  const result = reconcileClues({ existing, current, completed: true });
  assert.equal(result.duplicate, undefined);
  assert.equal(result.last.status, 'used');
  assert.equal(result.last.pinned, true);
  assert.equal(result.last.answer, 'ROAD');
});

test('sortCluesForDisplay puts solved clues below pending ones in order', () => {
  const entries = [
    ['solved-2', { status: 'used', pinned: true, solvedAt: 200, order: 1 }],
    ['pending-2', { status: 'candidate', order: 2 }],
    ['solved-1', { status: 'used', pinned: true, solvedAt: 100, order: 0 }],
    ['pending-1', { status: 'none', order: 0 }]
  ];

  const sorted = sortCluesForDisplay(entries).map(([key]) => key);
  assert.deepEqual(sorted, ['pending-1', 'pending-2', 'solved-1', 'solved-2']);
});
