import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAnagramIndex, findAnagrams, hasWord, searchWords, sortLetters } from '../shared/anagrams.js';
import { describeAnagramQuery } from '../shared/helpers.js';

const fullIndex = buildAnagramIndex(
  readFileSync(new URL('../public/data/words.txt', import.meta.url), 'utf8')
);

test('sortLetters normalizes and sorts ASCII letters', () => {
  assert.equal(sortLetters('name'), 'AEMN');
  assert.equal(sortLetters('Maven'), 'AEMNV');
  assert.equal(sortLetters('  a-b! c '), 'ABC');
  assert.equal(sortLetters(''), '');
});

test('buildAnagramIndex deduplicates and buckets by sorted signature', () => {
  const index = buildAnagramIndex('name\nmane\nNAME\nmean\namen\ninvalid1\na\n');
  assert.equal(index.size, 4);
  assert.deepEqual(index.map.get('AEMN')?.sort(), ['AMEN', 'MANE', 'MEAN', 'NAME']);
});

test('describeAnagramQuery covers deterministic and unspecified anagram clues', () => {
  assert.deepEqual(
    describeAnagramQuery('Drop the third letter from MAVEN and anagram', 'MAVEN'),
    {
      mode: 'exact',
      pool: 'AEMN',
      exclude: null,
      label: 'drop 3rd letter (V) (MAEN), then anagram'
    }
  );
  assert.deepEqual(describeAnagramQuery('Anagram NAME', 'NAME'), {
    mode: 'exact',
    pool: 'AEMN',
    exclude: 'NAME',
    label: 'anagram letters'
  });
  assert.equal(describeAnagramQuery('Drop a letter from MAVEN and anagram', 'MAVEN')?.mode, 'drop-one');
  assert.equal(
    describeAnagramQuery('Drop two letters from MAVEN and anagram', 'MAVEN')?.mode,
    'drop-two'
  );
  assert.equal(
    describeAnagramQuery('Drop a bigram from GRINCH and anagram', 'GRINCH')?.mode,
    'drop-two'
  );
  assert.equal(describeAnagramQuery('Add a letter to NAME and anagram', 'NAME')?.mode, 'add-one');
  assert.equal(
    describeAnagramQuery('Change one letter in NAME and anagram', 'NAME')?.mode,
    'change-one'
  );
  assert.equal(
    describeAnagramQuery('Double a letter in CAT and anagram', 'CAT')?.mode,
    'double-one'
  );

  // Non-anagram, reverse, sound, and multi-word clues return null.
  assert.equal(describeAnagramQuery('Drop the last letter from MAVEN', 'MAVEN'), null);
  assert.equal(describeAnagramQuery('Drop a letter from MAVEN, reverse, and anagram', 'MAVEN'), null);
  assert.equal(describeAnagramQuery('Add a /d/ sound to RAY and anagram', 'RAY'), null);
  assert.equal(describeAnagramQuery('Anagram OLD MAN', 'OLD MAN'), null);
});

test('findAnagrams returns real English words from the bundled ENABLE1 dictionary', () => {
  assert.ok(fullIndex.size > 100_000, `expected >100k words, got ${fullIndex.size}`);

  const dropThird = findAnagrams(
    describeAnagramQuery('Drop the third letter from MAVEN and anagram', 'MAVEN'),
    fullIndex,
    { targetLength: 4 }
  );
  assert.ok(dropThird.words.includes('NAME'));
  assert.ok(dropThird.words.includes('MANE'));

  const dropMiddle = findAnagrams(
    describeAnagramQuery('Drop the middle letter from MAVEN and anagram', 'MAVEN'),
    fullIndex,
    { targetLength: 4 }
  );
  assert.ok(dropMiddle.words.includes('NAME'));

  const dropOne = findAnagrams(
    describeAnagramQuery('Drop a letter from MAVEN and anagram', 'MAVEN'),
    fullIndex,
    { targetLength: 4 }
  );
  for (const expected of ['NAME', 'NAVE', 'VANE']) {
    assert.ok(dropOne.words.includes(expected), `expected ${expected} in drop-one results`);
  }

  const addNamed = findAnagrams(
    describeAnagramQuery('Add an I to STYX and anagram to get a number', 'STYX'),
    fullIndex,
    { targetLength: 5 }
  );
  assert.ok(addNamed.words.includes('SIXTY'));

  const addOne = findAnagrams(
    describeAnagramQuery('Add a letter to NAME and anagram', 'NAME'),
    fullIndex,
    { targetLength: 5, limit: 200 }
  );
  assert.ok(addOne.words.includes('MAVEN'));
  assert.ok(addOne.words.includes('MEANT'));

  const changeNamed = findAnagrams(
    describeAnagramQuery(
      'Change the first letter of NAME to a T and anagram to get some folks working together',
      'NAME',
      'Change the first letter of ^ to a T and anagram to get some folks working together'
    ),
    fullIndex,
    { targetLength: 4 }
  );
  assert.ok(changeNamed.words.includes('TEAM'));

  const changeOne = findAnagrams(
    describeAnagramQuery('Change one letter in NAME and anagram', 'NAME'),
    fullIndex,
    { targetLength: 4, limit: 200 }
  );
  assert.ok(changeOne.words.includes('TEAM'));
  assert.equal(changeOne.words.includes('NAME'), false);

  const doubleOne = findAnagrams(
    describeAnagramQuery('Double a letter in CAT and anagram', 'CAT'),
    fullIndex,
    { targetLength: 4 }
  );
  assert.ok(doubleOne.words.includes('TACT'));
});

test('findAnagrams enforces limit and targetLength and handles empty input', () => {
  const index = buildAnagramIndex('amen\nmane\nmean\nname\nteam\nmeat\n');
  const limited = findAnagrams({ mode: 'exact', pool: 'AEMN', exclude: null, label: 'test' }, index, {
    limit: 2
  });
  assert.equal(limited.words.length, 2);
  assert.equal(limited.total, 4);

  const wrongLen = findAnagrams({ mode: 'exact', pool: 'AEMN', exclude: null, label: 'test' }, index, {
    targetLength: 5
  });
  assert.deepEqual(wrongLen, { words: [], total: 0, label: 'test' });

  assert.deepEqual(findAnagrams(null, index), { words: [], total: 0, label: '' });
  assert.deepEqual(findAnagrams({ mode: 'exact', pool: 'AEMN' }, null), {
    words: [],
    total: 0,
    label: ''
  });
});

test('hasWord and searchWords support exact lookups, filters, and accurate totals', () => {
  assert.equal(hasWord(fullIndex, 'name'), true);
  assert.equal(hasWord(fullIndex, '  TEAM  '), true);
  assert.equal(hasWord(fullIndex, 'zzzzzz'), false);
  assert.equal(hasWord(null, 'name'), false);

  const filtered = searchWords(fullIndex, {
    startsWith: 'MA',
    endsWith: 'EN',
    length: 5,
    limit: 50
  });
  assert.ok(filtered.words.includes('MAVEN'));
  assert.ok(filtered.words.every((w) => w.startsWith('MA') && w.endsWith('EN') && w.length === 5));

  const excluded = searchWords(fullIndex, {
    startsWith: 'MA',
    endsWith: 'EN',
    length: 5,
    exclude: 'MAVEN'
  });
  assert.equal(excluded.words.includes('MAVEN'), false);

  const broad = searchWords(fullIndex, { contains: 'E', limit: 20 });
  assert.equal(broad.words.length, 20);
  assert.ok(broad.total > 50_000, `expected accurate total >50k, got ${broad.total}`);
  assert.deepEqual(broad.words, [...broad.words].sort());

  assert.deepEqual(searchWords(null, { contains: 'E' }), { words: [], total: 0 });
});
