import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RADDLE_ORIGIN,
  addDays,
  analyzeClueLength,
  computeStats,
  computeStreak,
  explainClue,
  formatDuration,
  getStreakStatus,
  isRaddleTab,
  isValidDateKey,
  isValidPuzzleState,
  isValidReminderTime,
  nextReminderTime,
  parsePuzzleDate,
  pickRaddleTab,
  puzzleUrl,
  reconcileClues,
  stableClueKey
} from '../shared/helpers.js';

test('reconcileClues pairs solved answers with vanished keys by position', () => {
  const result = reconcileClues({
    existing: {
      v1: { text: 'Clue one ^', status: 'none' },
      v2: { text: 'Clue two ^', status: 'none' }
    },
    current: [{ key: 'pending', text: 'Pending ^', currentWord: 'CAT' }],
    vanishedKeys: ['v1', 'v2'],
    solvedAnswers: ['DOG', 'BIRD'],
    activeChanged: true,
    now: 1234
  });

  assert.equal(result.v1.status, 'used');
  assert.equal(result.v1.answer, 'DOG');
  assert.equal(result.v1.pinned, true);
  assert.equal(result.v1.solvedAt, 1234);
  assert.equal(result.v2.answer, 'BIRD');
  assert.equal(result.v2.status, 'used');
  assert.equal(result.pending.status, 'none');
});

test('reconcileClues ignores unpaired answers and drops unpinned vanished clues', () => {
  const result = reconcileClues({
    existing: {
      v1: { text: 'Clue one ^', status: 'candidate' },
      v2: { text: 'Clue two ^', status: 'none' }
    },
    current: [],
    vanishedKeys: ['v1'],
    solvedAnswers: ['DOG', 'EXTRA'],
    activeChanged: true
  });

  assert.equal(result.v1.answer, 'DOG');
  assert.equal(result.v2, undefined);
  assert.deepEqual(Object.keys(result), ['v1']);
});

test('reconcileClues keeps pinned clues sticky across an active rung change', () => {
  const existing = {
    pinned: {
      text: 'Clue ^ → BLACK', status: 'used', pinned: true,
      answer: 'BLACK', solvedAt: 10, order: 0
    },
    maybe: { text: 'Maybe ^', status: 'candidate' }
  };
  const current = [
    { key: 'pinned', text: 'Clue ^ → BLACK', currentWord: 'OLD' },
    { key: 'maybe', text: 'Maybe ^', currentWord: 'OLD' }
  ];

  const result = reconcileClues({ existing, current, activeChanged: true, now: 99 });
  assert.equal(result.pinned.status, 'used');
  assert.equal(result.pinned.pinned, true);
  assert.equal(result.pinned.answer, 'BLACK');
  assert.equal(result.pinned.solvedAt, 10, 'a pinned clue keeps its original solve time');
  assert.equal(result.pinned.order, 0, 'pinned clues follow the current bank position');
  assert.equal(result.maybe.status, 'none');
});

test('reconcileClues cleans site-rewritten clues on a completed puzzle but keeps pinned ones', () => {
  const existing = {
    pinned: { text: 'LOST and ____ → FOUND', status: 'used', pinned: true, answer: 'FOUND' }
  };
  const current = [
    { key: 'rewritten', text: 'Change the vowel in RAID to get a road →  ROAD', currentWord: 'RAID' },
    { key: 'pending', text: 'A clue with no visible answer', currentWord: 'RAID' }
  ];

  const result = reconcileClues({ existing, current, completed: true, now: 500 });
  assert.equal(result.pinned.pinned, true);
  assert.equal(result.rewritten.status, 'used');
  assert.equal(result.rewritten.pinned, true);
  assert.equal(result.rewritten.answer, 'ROAD');
  assert.equal(result.rewritten.solvedAt, 500);
  assert.equal(result.pending, undefined);
});

test('computeStats counts manually completed puzzles and ignores invalid timings', () => {
  const data = {
    puzzles: {
      a: {
        date: '2026-11-22', manuallyCompleted: true, completed: false,
        startedAt: 1000, completedAt: 11000, rungs: {}, clues: {}
      },
      b: {
        date: '2026-11-21', completed: true, hintClicks: 3,
        startedAt: 1000, completedAt: 500, rungs: {}, clues: {}
      },
      c: {
        date: '2026-11-20', completed: false,
        rungs: { 1: { note: ' idea ' } }, clues: { k: { status: 'ruled' } }
      }
    }
  };

  const stats = computeStats(data, new Date(2026, 10, 22));
  assert.equal(stats.completed, 2);
  assert.equal(stats.streak, 2);
  assert.equal(stats.averageMs, 10000, 'only the valid timing contributes to the average');
  assert.equal(stats.hintFree, 1, 'a missing hintClicks value counts as zero');
  assert.equal(stats.notes, 2);
});

test('computeStats counts notes stored in array-shaped rungs', () => {
  const stats = computeStats({
    puzzles: {
      a: {
        completed: false,
        rungs: [{}, { note: 'clue idea' }, { note: '   ' }, { guess: 'CAT', note: 'another' }],
        clues: {}
      }
    }
  });
  assert.equal(stats.notes, 2);
});

test('computeStats returns zeroes with no puzzles', () => {
  assert.deepEqual(computeStats({}, new Date(2026, 10, 22)), {
    completed: 0, streak: 0, averageMs: 0, hintFree: 0, notes: 0
  });
});

test('isValidReminderTime only accepts strict 24-hour HH:MM values', () => {
  assert.equal(isValidReminderTime('00:00'), true);
  assert.equal(isValidReminderTime('09:05'), true);
  assert.equal(isValidReminderTime('23:59'), true);
  assert.equal(isValidReminderTime('9:5'), false);
  assert.equal(isValidReminderTime('24:00'), false);
  assert.equal(isValidReminderTime('20:60'), false);
  assert.equal(isValidReminderTime('not-a-time'), false);
  assert.equal(isValidReminderTime(null), false);
});

test('nextReminderTime falls back to the default time for invalid input', () => {
  const now = new Date(2026, 10, 22, 21, 0, 0);
  const when = new Date(nextReminderTime('not-a-time', now));
  assert.equal(when.getHours(), 20);
  assert.equal(when.getMinutes(), 0);
  assert.equal(when.getDate(), 23, 'a passed time rolls to tomorrow');

  const morning = new Date(2026, 10, 22, 8, 0, 0);
  assert.equal(new Date(nextReminderTime('9:5', morning)).getHours(), 20);
  assert.equal(new Date(nextReminderTime('25:99', morning)).getHours(), 20);
  assert.equal(new Date(nextReminderTime('24:00', morning)).getHours(), 20);
  assert.equal(new Date(nextReminderTime('20:60', morning)).getHours(), 20);
});

test('nextReminderTime accepts valid HH:MM values and rolls a passed time to tomorrow', () => {
  const morning = new Date(2026, 10, 22, 8, 0, 0);
  const valid = new Date(nextReminderTime('09:05', morning));
  assert.equal(valid.getHours(), 9);
  assert.equal(valid.getMinutes(), 5);
  assert.equal(valid.getDate(), 22);

  const late = new Date(nextReminderTime('23:59', new Date(2026, 10, 22, 23, 59, 30)));
  assert.equal(late.getDate(), 23);
  assert.equal(late.getHours(), 23);
  assert.equal(late.getMinutes(), 59);
});

test('getStreakStatus counts manual solves and ignores records without a date', () => {
  const now = new Date(2026, 10, 22, 9, 0);
  assert.deepEqual(getStreakStatus({}, now), {
    today: '2026-11-22', streak: 0, playedToday: false
  });

  const status = getStreakStatus({
    puzzles: {
      a: { date: '2026-11-22', manuallyCompleted: true, completed: false },
      b: { date: '2026-11-21', completed: true },
      c: { date: '2026-11-20', completed: true },
      d: { completed: true }
    }
  }, now);
  assert.equal(status.streak, 3);
  assert.equal(status.playedToday, true);
});

test('stableClueKey normalizes whitespace and keeps different clues distinct', () => {
  assert.equal(
    stableClueKey('  Change  one\n letter in ^  '),
    stableClueKey('Change one letter in ^')
  );
  const keys = new Set([
    'Change one letter in ^',
    'Add a letter to ^',
    'Drop a letter ^'
  ].map(stableClueKey));
  assert.equal(keys.size, 3);
  assert.equal(stableClueKey(null), '');
});

test('parsePuzzleDate handles header fallbacks and lets the URL win', () => {
  assert.equal(parsePuzzleDate('', 'November 5, 2026'), '2026-11-05');
  assert.equal(parsePuzzleDate('', '11/22/2026'), '2026-11-22');
  assert.equal(parsePuzzleDate('', 'Whatever 22, 2026'), null);
  assert.equal(parsePuzzleDate('', ''), null);
  assert.equal(
    parsePuzzleDate('https://raddle.quest/2026/11/22', 'November 23, 2026'),
    '2026-11-22'
  );
});

function restoreTz(original) {
  if (original === undefined) delete process.env.TZ;
  else process.env.TZ = original;
}

test('parsePuzzleDate keeps an ISO header date in a negative-offset timezone', () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    assert.equal(parsePuzzleDate('', '2026-11-22'), '2026-11-22');
  } finally {
    restoreTz(original);
  }
});

test('addDays and computeStreak are calendar-correct across DST transitions', () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    assert.equal(addDays('2026-03-07', 1), '2026-03-08');
    assert.equal(addDays('2026-03-08', -1), '2026-03-07');
    assert.equal(addDays('2026-10-31', 1), '2026-11-01');
    assert.equal(addDays('2026-11-01', -1), '2026-10-31');
    assert.equal(
      computeStreak(['2026-03-08', '2026-03-07'], new Date(2026, 2, 8, 12, 0)),
      2
    );
  } finally {
    restoreTz(original);
  }
});

test('pickRaddleTab prefers the active raddle tab in the requested window', () => {
  const tabs = [
    { id: 1, windowId: 10, active: false, url: 'https://raddle.quest/' },
    { id: 2, windowId: 10, active: true, url: 'https://raddle.quest/2026/11/01' },
    { id: 3, windowId: 20, active: true, url: 'https://raddle.quest/2026/11/02' }
  ];
  assert.equal(pickRaddleTab(tabs, 10)?.id, 2);
  assert.equal(pickRaddleTab(tabs, 20)?.id, 3);
  assert.equal(pickRaddleTab(tabs, 99)?.id, 1);
});

test('formatDuration never reports negative elapsed time', () => {
  assert.equal(formatDuration(-5000), '00:00');
});

test('formatDuration handles minute, hour and boundary values', () => {
  assert.equal(formatDuration(59_999), '00:59');
  assert.equal(formatDuration(3_599_999), '59:59');
  assert.equal(formatDuration(3_600_000), '1h 00m');
});

test('explainClue covers the remaining phrasing branches', () => {
  assert.equal(explainClue(null), null);
  assert.equal(explainClue('change the vowel sound to make a new word').label, 'Vowel sound');
  assert.equal(explainClue('add a letter to the front').label, 'Add to the front');
  assert.equal(explainClue('double the letter T').label, 'Double a letter');
  assert.equal(explainClue('insert a letter somewhere inside').label, 'Insert a letter');
  assert.equal(explainClue('reverse the letters').label, 'Reverse');
  assert.equal(explainClue('a word that will rhyme').label, 'Rhyme');
  assert.equal(explainClue('a ____ of tea').label, 'Fill the blank');
});

test('analyzeClueLength ignores incomplete input instead of guessing', () => {
  assert.deepEqual(analyzeClueLength('', 'CAT', 3), { fits: null, reason: null });
  assert.deepEqual(analyzeClueLength('Add a letter', '', 3), { fits: null, reason: null });
  assert.deepEqual(analyzeClueLength('Add a letter to CAT', 'CAT', NaN), {
    fits: null,
    reason: null
  });
});

test('isRaddleTab matches only the exact raddle.quest origin', () => {
  assert.equal(isRaddleTab({ url: 'https://raddle.quest/2026/11/22' }), true);
  assert.equal(isRaddleTab({ pendingUrl: 'https://raddle.quest/' }), true);
  assert.equal(isRaddleTab({ url: 'https://evil-raddle.quest/' }), false);
  assert.equal(isRaddleTab({ url: 'https://sub.raddle.quest/' }), false);
  assert.equal(isRaddleTab({ url: 'not a url' }), false);
  assert.equal(isRaddleTab({}), false);
});

test('puzzleUrl refuses impossible or malformed dates', () => {
  assert.equal(puzzleUrl('2026-11-22'), `${RADDLE_ORIGIN}/2026/11/22`);
  assert.equal(puzzleUrl(null), RADDLE_ORIGIN);
  assert.equal(puzzleUrl('not-a-date'), RADDLE_ORIGIN);
  assert.equal(puzzleUrl('2026-13-45'), RADDLE_ORIGIN);
  assert.equal(puzzleUrl('2026-02-30'), RADDLE_ORIGIN);
});

test('isValidDateKey accepts only real calendar dates', () => {
  assert.equal(isValidDateKey('2026-11-22'), true);
  assert.equal(isValidDateKey('2024-02-29'), true);
  assert.equal(isValidDateKey('2026-02-29'), false);
  assert.equal(isValidDateKey('2026-13-01'), false);
  assert.equal(isValidDateKey('nope'), false);
  assert.equal(isValidDateKey(null), false);
});

test('parsePuzzleDate ignores an impossible URL date and falls back to the header', () => {
  assert.equal(
    parsePuzzleDate('https://raddle.quest/2026/13/45', 'Sun, November 22, 2026'),
    '2026-11-22'
  );
  assert.equal(parsePuzzleDate('https://raddle.quest/2026/02/30', ''), null);
});

test('addDays returns null for a malformed date key', () => {
  assert.equal(addDays('garbage', 1), null);
});

test('computeStreak tolerates duplicates, an empty list and null', () => {
  const now = new Date(2026, 10, 22, 12, 0);
  assert.equal(computeStreak([], now), 0);
  assert.equal(computeStreak(null, now), 0);
  assert.equal(computeStreak(['2026-11-22', '2026-11-22'], now), 1);
});

test('nextReminderTime at the exact reminder minute rolls to tomorrow', () => {
  const now = new Date(2026, 10, 22, 20, 0, 0);
  assert.equal(new Date(nextReminderTime('20:00', now)).getDate(), 23);
});

test('isValidPuzzleState rejects malformed page payloads', () => {
  assert.equal(isValidPuzzleState({ key: '123' }), true);
  assert.equal(isValidPuzzleState(null), false);
  assert.equal(isValidPuzzleState({ key: '' }), false);
  assert.equal(isValidPuzzleState({ key: 'x'.repeat(201) }), false);
  assert.equal(isValidPuzzleState({ key: '1', rungs: 'nope' }), false);
  assert.equal(
    isValidPuzzleState({ key: '1', clues: Array.from({ length: 501 }, () => ({})) }),
    false
  );
  assert.equal(isValidPuzzleState({ key: '1', activeIndex: 1.5 }), false);
  assert.equal(isValidPuzzleState({ key: '1', num: Number.NaN }), false);
  for (const unsafe of ['__proto__', 'constructor', 'prototype']) {
    assert.equal(isValidPuzzleState({ key: unsafe }), false);
  }
});

test('reconcileClues pins accented answers instead of deleting the clue', () => {
  const result = reconcileClues({
    existing: {},
    current: [{ key: 'k', text: 'A clue → CAFÉ', currentWord: 'X' }],
    siteCompleted: true,
    now: 1
  });
  assert.equal(result.k.pinned, true);
  assert.equal(result.k.answer, 'CAFÉ');
});
