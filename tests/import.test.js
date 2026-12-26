import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeImportedRecord, sanitizeImportedData } from '../shared/helpers.js';

test('sanitizeImportedData rejects non-objects and exports without puzzles', () => {
  for (const value of [null, [], 'x', 42]) {
    assert.throws(() => sanitizeImportedData(value), /Not a Raddle Companion export/);
  }
  assert.throws(() => sanitizeImportedData({}), /Invalid puzzles in export/);
  assert.throws(() => sanitizeImportedData({ puzzles: [] }), /Invalid puzzles in export/);
});

test('sanitizeImportedData drops unsafe keys and non-record puzzles', () => {
  const payload = JSON.parse(
    '{"puzzles":{"__proto__":{"x":1},"constructor":{"y":1},"ok":{"completed":true},"bad":"text","arr":[1]}}'
  );
  const { puzzles } = sanitizeImportedData(payload);
  assert.deepEqual(Object.keys(puzzles), ['ok']);
  assert.equal(puzzles.ok.completed, true);
});

test('sanitizeImportedData caps the puzzle count', () => {
  const puzzles = {};
  for (let index = 0; index < 10_001; index += 1) puzzles[`p${index}`] = {};
  assert.throws(() => sanitizeImportedData({ puzzles }), /Too many puzzles/);
});

test('normalizeImportedRecord coerces rungs and clues into writable shapes', () => {
  const record = normalizeImportedRecord({
    key: '42',
    rungs: 'ab',
    clues: { k: { status: 'hacked', text: 7 }, bad: 'x' }
  });
  assert.deepEqual(record.rungs, []);
  assert.equal(record.clues.k.status, 'none');
  assert.equal(record.clues.k.text, '');
  assert.equal(record.clues.bad, undefined);

  const fromObject = normalizeImportedRecord({
    rungs: { 1: { guess: 'CAT', note: 'n', startedAt: 100, solvedAt: 250, elapsedMs: 150 } },
    extraJunk: 'should-not-pass',
    celebratedAt: 123
  });
  assert.equal(fromObject.rungs.length, 2);
  assert.deepEqual(fromObject.rungs[0], {});
  assert.equal(fromObject.rungs[1].guess, 'CAT');
  assert.equal(fromObject.rungs[1].note, 'n');
  assert.equal(fromObject.rungs[1].startedAt, 100);
  assert.equal(fromObject.rungs[1].solvedAt, 250);
  assert.equal(fromObject.rungs[1].elapsedMs, 150);
  assert.equal('extraJunk' in fromObject, false);
  assert.equal(fromObject.celebratedAt, 123);
});

test('normalizeImportedRecord caps strings and validates statuses', () => {
  const record = normalizeImportedRecord({
    key: 'k',
    rungs: [{ guess: 'g'.repeat(600), note: 'n'.repeat(6000) }, 'junk'],
    clues: {
      c: { status: 'candidate', answer: 'A'.repeat(300), pinned: true, solvedAt: 5, order: 1 }
    }
  });
  assert.equal(record.rungs[0].guess.length, 500);
  assert.equal(record.rungs[0].note.length, 5000);
  assert.deepEqual(record.rungs[1], {});
  assert.equal(record.clues.c.status, 'candidate');
  assert.equal(record.clues.c.answer.length, 200);
  assert.equal(record.clues.c.pinned, true);
  assert.equal(record.clues.c.solvedAt, 5);
});

test('normalizeImportedRecord drops non-finite numbers and non-string metadata', () => {
  const record = normalizeImportedRecord({
    num: 'x',
    startedAt: Number.NaN,
    date: 5,
    direction: 'up',
    hintClicks: 3,
    completed: 'yes',
    manuallyCompleted: 1
  });
  assert.equal(record.num, undefined);
  assert.equal(record.startedAt, undefined);
  assert.equal(record.date, undefined);
  assert.equal(record.direction, 'up');
  assert.equal(record.hintClicks, 3);
  assert.equal(record.completed, false);
  assert.equal(record.manuallyCompleted, false);
});

test('sanitizeImportedData keeps only known, well-typed settings', () => {
  const { settings } = sanitizeImportedData({
    puzzles: {},
    settings: {
      reminderEnabled: true,
      reminderTime: '25:00',
      trackHints: 'no',
      streakAlertsEnabled: false,
      unknownSetting: 1
    }
  });
  assert.deepEqual(settings, { reminderEnabled: true, streakAlertsEnabled: false });
});
