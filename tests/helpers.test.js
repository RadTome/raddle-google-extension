import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  addDays,
  analyzeClueFit,
  analyzeClueLength,
  archiveStatusForDate,
  buildNudges,
  buildShareText,
  computeStats,
  computeStreak,
  explainClue,
  findRevealedClueKey,
  formatDuration,
  formatRungTarget,
  getStreakStatus,
  letterSignature,
  nextReminderTime,
  normalizeGuess,
  parsePuzzleDate,
  parseRungLength,
  parseRungWordLengths,
  pickRaddleTab,
  pickRandomUnplayed,
  previewClueTransform,
  primaryTabLabel,
  puzzleUrl,
  reconcileClues,
  sortCluesForDisplay,
  stableClueKey,
  validateCandidateAgainstClue
} from '../shared/helpers.js';

test('parseRungLength reads the number from a placeholder', () => {
  assert.equal(parseRungLength('◼️◼️◼️◼️ (4)'), 4);
  assert.equal(parseRungLength('◻️◻️◻️◻️◻️◻️◻️◻️◻️ (9)'), 9);
  assert.equal(parseRungLength('(3 3)'), 6);
  assert.equal(parseRungLength(''), null);
});

test('parseRungWordLengths and formatRungTarget handle single and multi-word rungs', () => {
  assert.deepEqual(parseRungWordLengths('◼️◼️◼️◼️ (4)'), [4]);
  assert.deepEqual(parseRungWordLengths('(3 3)'), [3, 3]);
  assert.equal(parseRungWordLengths(''), null);
  assert.equal(formatRungTarget({ length: 4, wordLengths: [4] }), '4 letters (1 word)');
  assert.equal(formatRungTarget({ length: 1, wordLengths: [1] }), '1 letter (1 word)');
  assert.equal(formatRungTarget({ length: 6, wordLengths: [3, 3] }), '6 letters (2 words: 3, 3)');
  assert.equal(formatRungTarget(null), null);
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
  assert.equal(DEFAULT_SETTINGS.cluePreviewEnabled, true);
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
  assert.equal(
    explainClue('Add a bigram (two letters) to the front of INCH to get a mean sort').label,
    'Bigram (2 letters)'
  );
  assert.equal(explainClue('Add a trigram to the front of AT').label, 'Trigram (3 letters)');
  assert.equal(explainClue('Add two letters to FISH to get a bird').label, 'Add multiple letters');
  assert.equal(
    explainClue('Drop the fourth letter from FLASH and reverse to get part of a football game').label,
    'Drop & reverse'
  );
  assert.equal(
    explainClue('Drop the last letter from PANT to get a piece of cookware').label,
    'Drop a letter'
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

  const dropOutside = analyzeClueLength(
    'Drop the outside letters from NAME to get a pellet',
    'NAME',
    4
  );
  assert.equal(dropOutside.fits, false);
  assert.equal(dropOutside.reason, '2 letters');

  const dropOuterFits = analyzeClueLength('Remove both outer letters from NAME', 'NAME', 2);
  assert.equal(dropOuterFits.fits, true);
  assert.equal(dropOuterFits.reason, '2 letters');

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

  const changeWithDefinitionVerb = analyzeClueLength(
    'Change one letter in BLONDIE to lose all flavor',
    'BLONDIE',
    5
  );
  assert.deepEqual(changeWithDefinitionVerb, { fits: false, reason: '7 letters' });

  const changeWithDefinitionVerbFits = analyzeClueLength(
    'Change one letter in BLOND to lose all flavor',
    'BLOND',
    5
  );
  assert.deepEqual(changeWithDefinitionVerbFits, { fits: true, reason: '5 letters' });

  const anagramWithDefinitionDouble = analyzeClueLength(
    'Anagram JUST to get a double agent',
    'JUST',
    5
  );
  assert.deepEqual(anagramWithDefinitionDouble, { fits: false, reason: '4 letters' });

  const dropWithDefinitionPut = analyzeClueLength(
    'Drop the S from CATS to put it away',
    'CATS',
    4
  );
  assert.deepEqual(dropWithDefinitionPut, { fits: false, reason: '3 letters' });

  const addPrefixAndAnagram = analyzeClueLength('Add a prefix to JUST and anagram', 'JUST', 4);
  assert.deepEqual(addPrefixAndAnagram, { fits: null, reason: null });

  const loseVowelAndAnagram = analyzeClueLength('Lose a vowel in JUST and anagram', 'JUST', 4);
  assert.deepEqual(loseVowelAndAnagram, { fits: null, reason: null });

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

  const bigramFrontFits = analyzeClueLength(
    'Add a bigram (two letters) to the front of INCH to get a mean sort',
    'INCH',
    6
  );
  assert.equal(bigramFrontFits.fits, true);
  assert.equal(bigramFrontFits.reason, '6 letters');

  const bigramFrontWrong = analyzeClueLength(
    'Add a bigram (two letters) to the front of INCH to get a mean sort',
    'INCH',
    5
  );
  assert.equal(bigramFrontWrong.fits, false);
  assert.equal(bigramFrontWrong.reason, '6 letters');

  const bigramEnd = analyzeClueLength('Add a bigram to the end of CAT', 'CAT', 5);
  assert.equal(bigramEnd.fits, true);
  assert.equal(bigramEnd.reason, '5 letters');

  const trigramFront = analyzeClueLength('Add a trigram to the front of AT', 'AT', 5);
  assert.equal(trigramFront.fits, true);
  assert.equal(trigramFront.reason, '5 letters');

  const pairAdd = analyzeClueLength('Add a pair of letters to the front of INCH', 'INCH', 6);
  assert.equal(pairAdd.fits, true);
  assert.equal(pairAdd.reason, '6 letters');

  const dropBigram = analyzeClueLength('Drop a bigram from GRINCH', 'GRINCH', 4);
  assert.equal(dropBigram.fits, true);
  assert.equal(dropBigram.reason, '4 letters');
});

test('analyzeClueFit catches missing letters, middle-letter parity, ordinal bounds, and a/an mismatches', () => {
  // Missing named letter overrides a matching length.
  assert.deepEqual(analyzeClueFit('Drop the K from NAME', 'NAME', 3), {
    fits: false,
    reason: 'NAME has no K',
    kind: 'letter'
  });
  assert.deepEqual(analyzeClueFit('Double the T in NAME', 'NAME', 5), {
    fits: false,
    reason: 'NAME has no T',
    kind: 'letter'
  });
  assert.deepEqual(analyzeClueFit('Change the R in NAME to a T', 'NAME', 4, 'Change the R in ^ to a T'), {
    fits: false,
    reason: 'NAME has no R',
    kind: 'letter'
  });
  // Present named letter still fits.
  assert.deepEqual(analyzeClueFit('Drop the S from JUST', 'JUST', 3), {
    fits: true,
    reason: '3 letters',
    kind: 'length'
  });
  // Even-length / short "middle letter" ruled out; odd-length works.
  assert.deepEqual(analyzeClueFit('Drop the middle letter from NAME', 'NAME', 3), {
    fits: false,
    reason: 'NAME (4 letters) has no single middle letter',
    kind: 'parity'
  });
  assert.deepEqual(analyzeClueFit('Drop the middle letter from BLONDIE', 'BLONDIE', 6), {
    fits: true,
    reason: '6 letters',
    kind: 'length'
  });
  // Ordinal out of bounds.
  assert.deepEqual(analyzeClueFit('Drop the fifth letter from SEA', 'SEA', 2), {
    fits: false,
    reason: 'SEA has only 3 letters',
    kind: 'letter'
  });
  // Unambiguous a/an mismatch.
  assert.deepEqual(
    analyzeClueFit(
      'Seinfeld character who might be the nemesis of an SEA?',
      'SEA',
      6,
      'Seinfeld character who might be the nemesis of an ^?'
    ),
    {
      fits: false,
      reason: "“an” doesn't fit SEA",
      kind: 'article'
    }
  );
  assert.deepEqual(
    analyzeClueFit('It keeps a APPLE in place', 'APPLE', 4, 'It keeps a ^ in place'),
    {
      fits: false,
      reason: "“a” doesn't fit APPLE",
      kind: 'article'
    }
  );
  // Safe non-false-positive article checks.
  for (const [text, word, key] of [
    ['Nemesis of an OLD MAN', 'OLD MAN', 'Nemesis of an ^'],
    ['Wait an HOUR', 'HOUR', 'Wait an ^'],
    ['Light an LED', 'LED', 'Light an ^'],
    ['Donate to an SPCA', 'SPCA', 'Donate to an ^'],
    ['Ride a UNICORN', 'UNICORN', 'Ride a ^'],
    ['Roll a ONE', 'ONE', 'Roll a ^'],
    ['Plan A APPLE', 'APPLE', 'Plan A ^'],
    ['Insert an I into NAME', 'NAME', 'Insert an I into ^']
  ]) {
    const verdict = analyzeClueFit(text, word, null, key);
    assert.notEqual(verdict.kind, 'article', `unexpected article rejection for "${text}"`);
  }
});

test('previewClueTransform previews deterministic letter operations and skips ambiguous ones', () => {
  assert.equal(
    previewClueTransform('Drop the last two letters from BLONDIE to get a hair color', 'BLONDIE')?.result,
    'BLOND'
  );
  assert.equal(
    previewClueTransform(
      'Drop the first two letters from BLONDIE then reverse to get what you are made from',
      'BLONDIE'
    )?.result,
    'EIDNO'
  );
  assert.equal(
    previewClueTransform(
      'Change the first letter of NAME to a T and anagram to get some folks working together',
      'NAME',
      'Change the first letter of ^ to a T and anagram to get some folks working together'
    )?.result,
    'A E M T'
  );
  assert.equal(
    previewClueTransform('Add an I to STYX and anagram to get a number', 'STYX')?.result,
    'I S T X Y'
  );
  assert.equal(
    previewClueTransform('Shift each letter of BCPVU back one space in the alphabet', 'BCPVU')?.result,
    'ABOUT'
  );
  assert.equal(previewClueTransform('Reverse DEVIL to have existed', 'DEVIL')?.result, 'LIVED');
  assert.equal(previewClueTransform('Move the first letter of SEA to the end', 'SEA')?.result, 'EAS');
  assert.equal(
    previewClueTransform('Drop the outside letters from NAME to get a pellet', 'NAME')?.result,
    'AM'
  );
  assert.equal(
    previewClueTransform('Drop the third letter from MAVEN and anagram', 'MAVEN')?.result,
    'A E M N'
  );

  // Ambiguous / non-deterministic clues return null.
  assert.equal(previewClueTransform('Drop a bigram (two letters) from BLONDIE', 'BLONDIE'), null);
  assert.equal(previewClueTransform('Insert an I into RAN', 'RAN'), null);
  assert.equal(previewClueTransform('Change one letter in BLOND to lose all flavor', 'BLOND'), null);
  assert.equal(previewClueTransform('Append a /d/ sound to RAY', 'RAY'), null);
  assert.equal(previewClueTransform('Reverse OLD MAN', 'OLD MAN'), null);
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

test('normalizeGuess and letterSignature normalize candidate strings', () => {
  assert.equal(normalizeGuess('  old   man  '), 'OLD MAN');
  assert.equal(letterSignature('old man'), 'ADLMNO');
});

test('validateCandidateAgainstClue handles exact, drop+reverse, shift, and unspecified anagram clues', () => {
  // Exact non-scramble transform.
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'BLOND',
      clueText: 'Drop the last two letters from BLONDIE to get a hair color',
      currentWord: 'BLONDIE',
      targetLength: 5
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'BLAND',
      clueText: 'Drop the last two letters from BLONDIE to get a hair color',
      currentWord: 'BLONDIE',
      targetLength: 5
    }).ok,
    false
  );

  // Drop + reverse must compare against the exact reversed result.
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'EIDNO',
      clueText: 'Drop the first two letters from BLONDIE then reverse to get what you are made from',
      currentWord: 'BLONDIE',
      targetLength: 5
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'BLOND',
      clueText: 'Drop the first two letters from BLONDIE then reverse to get what you are made from',
      currentWord: 'BLONDIE',
      targetLength: 5
    }).ok,
    false
  );

  // Shift checks the exact shifted result.
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'ABOUT',
      clueText: 'Shift each letter of BCPVU back one space in the alphabet',
      currentWord: 'BCPVU',
      targetLength: 5
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'ZZZZZ',
      clueText: 'Shift each letter of BCPVU back one space in the alphabet',
      currentWord: 'BCPVU',
      targetLength: 5
    }).ok,
    false
  );

  // Unspecified drop + anagram (regression test for Blocker #2).
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'NAME',
      clueText: 'Drop a letter from MAVEN and anagram',
      currentWord: 'MAVEN',
      targetLength: 4
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'TEAM',
      clueText: 'Drop a letter from MAVEN and anagram',
      currentWord: 'MAVEN',
      targetLength: 4
    }).ok,
    false
  );

  // Unspecified add + anagram.
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'MAVEN',
      clueText: 'Add a letter to NAME and anagram',
      currentWord: 'NAME',
      targetLength: 5
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'TABLE',
      clueText: 'Add a letter to NAME and anagram',
      currentWord: 'NAME',
      targetLength: 5
    }).ok,
    false
  );

  // Unspecified change one letter + anagram.
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'TEAM',
      clueText: 'Change one letter in NAME and anagram',
      currentWord: 'NAME',
      targetLength: 4
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'NAME',
      clueText: 'Change one letter in NAME and anagram',
      currentWord: 'NAME',
      targetLength: 4
    }).ok,
    false
  );

  // Unspecified double one letter + anagram.
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'TACT',
      clueText: 'Double a letter in CAT and anagram',
      currentWord: 'CAT',
      targetLength: 4
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'CATS',
      clueText: 'Double a letter in CAT and anagram',
      currentWord: 'CAT',
      targetLength: 4
    }).ok,
    false
  );

  // Change one letter (no anagram) checks Hamming distance 1.
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'BLAND',
      clueText: 'Change one letter in BLOND to lose all flavor',
      currentWord: 'BLOND',
      targetLength: 5
    }).ok,
    true
  );
  assert.equal(
    validateCandidateAgainstClue({
      candidate: 'BRAND',
      clueText: 'Change one letter in BLOND to lose all flavor',
      currentWord: 'BLOND',
      targetLength: 5
    }).ok,
    false
  );
});

test('buildShareText formats hint-free, hinted, streak, and untimed summaries', () => {
  assert.equal(
    buildShareText(
      { num: 669, fromWord: 'BOILED', toWord: 'HAM', startedAt: 1000, completedAt: 66000, hintClicks: 0 },
      { streak: 4 }
    ),
    'Raddle #669 BOILED → HAM · ⏱ 01:05 · 🟩 no hints · 🔥 4-day streak · https://raddle.quest/'
  );
  assert.equal(
    buildShareText({ fromWord: 'SEA', toWord: 'SALT', hintClicks: 2 }, { streak: 0 }),
    'Raddle puzzle SEA → SALT · 💡 2 hints · https://raddle.quest/'
  );
});

test('archiveStatusForDate and pickRandomUnplayed classify local puzzle history', () => {
  const puzzles = {
    a: { date: '2026-12-01', completed: true },
    b: { date: '2026-12-02', completed: false }
  };
  assert.equal(archiveStatusForDate('2026-12-01', puzzles).status, 'completed');
  assert.equal(archiveStatusForDate('2026-12-02', puzzles).status, 'in-progress');
  assert.equal(archiveStatusForDate('2026-12-03', puzzles).status, 'unplayed');

  const themes = [
    {
      slug: 't1',
      name: 'Theme 1',
      puzzles: [
        { num: 1, date: '2026-12-01' },
        { num: 2, date: '2026-12-02' },
        { num: 3, date: '2026-12-03' }
      ]
    }
  ];
  assert.equal(pickRandomUnplayed(themes, puzzles)?.date, '2026-12-03');
  assert.equal(pickRandomUnplayed(themes, { ...puzzles, c: { date: '2026-12-03', manuallyCompleted: true } }), null);
});

test('buildNudges summarizes fits and qualifies single wordplay match when phrase clues remain', () => {
  const clues = {
    'Change one letter in ^ to get a color': {
      text: 'Change one letter in BLOND to get a color',
      currentWord: 'BLOND'
    },
    'Drop a letter from ^': {
      text: 'Drop a letter from BLOND',
      currentWord: 'BLOND'
    },
    'Famous French ^': {
      text: 'Famous French BLOND',
      currentWord: 'BLOND'
    }
  };
  const nudges = buildNudges({ clues, targetLength: 5, targetLabel: '5 letters', revealedKey: null });
  assert.equal(nudges.length, 3);
  assert.match(nudges[0].text, /1 clue could fit 5 letters/);
  assert.match(nudges[2].text, /Only 1 wordplay clue matches by length/);
  assert.match(nudges[2].text, /1 phrase\/blank clue could still be right/);

  const revealed = buildNudges({ clues, targetLength: 5, targetLabel: '5 letters', revealedKey: 'Famous French ^' });
  assert.match(revealed[2].text, /site hint already revealed/);
});
