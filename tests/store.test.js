import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, STORAGE_KEY } from '../shared/helpers.js';
import {
  clearStore,
  getPuzzleRecord,
  getSettings,
  getStore,
  setStore,
  updateStore
} from '../shared/store.js';

// store.js looks up the global chrome binding at call time, so a per-test
// in-memory storage mock is enough; no extension APIs are required.
function installStorage(initial = {}) {
  const record = { ...initial };
  const calls = { get: [], set: [], remove: [] };
  globalThis.chrome = {
    storage: {
      local: {
        async get(keys) {
          calls.get.push(keys);
          if (typeof keys === 'string') {
            return Object.prototype.hasOwnProperty.call(record, keys) ? { [keys]: record[keys] } : {};
          }
          if (Array.isArray(keys)) {
            const result = {};
            for (const key of keys) if (key in record) result[key] = record[key];
            return result;
          }
          return { ...record };
        },
        async set(values) {
          calls.set.push(values);
          Object.assign(record, values);
        },
        async remove(keys) {
          calls.remove.push(keys);
          for (const key of Array.isArray(keys) ? keys : [keys]) delete record[key];
        }
      }
    }
  };
  return { calls, record };
}

test('getStore returns full defaults when nothing is stored', async () => {
  const { calls } = installStorage();
  const data = await getStore();
  assert.deepEqual(data, {
    settings: { ...DEFAULT_SETTINGS },
    puzzles: {},
    archiveCache: null
  });
  assert.deepEqual(calls.get, [STORAGE_KEY]);
});

test('getStore merges partial saved settings without mutating defaults', async () => {
  installStorage({
    [STORAGE_KEY]: {
      settings: { reminderEnabled: true, reminderTime: '07:30' },
      puzzles: { '42': { completed: true } }
    }
  });

  const data = await getStore();
  assert.equal(data.settings.reminderEnabled, true);
  assert.equal(data.settings.reminderTime, '07:30');
  assert.equal(data.settings.trackHints, DEFAULT_SETTINGS.trackHints);
  assert.equal(data.settings.celebrationsEnabled, DEFAULT_SETTINGS.celebrationsEnabled);
  assert.deepEqual(data.puzzles, { '42': { completed: true } });
  assert.equal(DEFAULT_SETTINGS.reminderEnabled, false);
});

test('getStore preserves stored archiveCache and top-level fields', async () => {
  const archiveCache = { fetchedAt: 123, themes: [{ slug: 'animals' }] };
  installStorage({ [STORAGE_KEY]: { archiveCache, extra: 'kept' } });
  const data = await getStore();
  assert.deepEqual(data.archiveCache, archiveCache);
  assert.equal(data.extra, 'kept');
});

test('setStore writes a normalized record under the versioned storage key', async () => {
  const { calls, record } = installStorage();
  await setStore({ settings: { reminderEnabled: true }, puzzles: {} });
  assert.deepEqual(Object.keys(calls.set[0]), [STORAGE_KEY]);
  const stored = calls.set[0][STORAGE_KEY];
  assert.equal(stored.settings.reminderEnabled, true);
  assert.equal(stored.settings.reminderTime, DEFAULT_SETTINGS.reminderTime);
  assert.deepEqual(stored.puzzles, {});
  assert.deepEqual(record[STORAGE_KEY], stored);
  assert.equal((await getStore()).settings.reminderEnabled, true);
});

test('updateStore mutates, persists and returns the mutator result', async () => {
  const { calls } = installStorage({
    [STORAGE_KEY]: { puzzles: { '42': { completed: false } } }
  });

  const result = await updateStore((data) => {
    data.settings.trackHints = false;
    data.puzzles['42'].completed = true;
    return 'done';
  });

  assert.equal(result, 'done');
  assert.equal(calls.set.length, 1);
  const persisted = await getStore();
  assert.equal(persisted.settings.trackHints, false);
  assert.equal(persisted.puzzles['42'].completed, true);
  assert.equal(persisted.settings.reminderTime, '20:00');
});

test('updateStore does not persist when the mutator throws', async () => {
  const { calls } = installStorage();
  await assert.rejects(
    () => updateStore(() => { throw new Error('nope'); }),
    /nope/
  );
  assert.deepEqual(calls.set, []);
});

test('getSettings and getPuzzleRecord read from the same store', async () => {
  installStorage({
    [STORAGE_KEY]: {
      settings: { reminderEnabled: true },
      puzzles: { '42': { num: 42, completed: true } }
    }
  });

  assert.equal((await getSettings()).reminderEnabled, true);
  assert.deepEqual(await getPuzzleRecord('42'), { num: 42, completed: true });
  assert.equal(await getPuzzleRecord('missing'), null);
});

test('clearStore drains queued writes before removing stored data', async () => {
  const { calls, record } = installStorage({
    [STORAGE_KEY]: { puzzles: { '42': { completed: true } } }
  });

  const pending = updateStore((data) => { data.settings.trackHints = false; });
  await clearStore();
  await pending;

  assert.equal(record[STORAGE_KEY], undefined);
  assert.ok(calls.remove.includes(STORAGE_KEY));
  assert.equal((await getStore()).settings.trackHints, DEFAULT_SETTINGS.trackHints);
});

test('writes scheduled after clearStore run after the remove', async () => {
  const { calls, record } = installStorage();

  const first = updateStore((data) => { data.puzzles.a = { key: 'a' }; });
  const cleared = clearStore();
  const later = updateStore((data) => { data.puzzles.b = { key: 'b' }; });
  await Promise.all([first, cleared, later]);

  assert.deepEqual(calls.remove, [STORAGE_KEY]);
  assert.deepEqual(Object.keys((await getStore()).puzzles), ['b']);
});

test('getStore drops unsafe keys and non-record puzzle entries', async () => {
  installStorage({
    [STORAGE_KEY]: JSON.parse(
      '{"puzzles":{"__proto__":{"x":1},"constructor":{"y":1},"prototype":{"z":1},"ok":{"completed":true},"bad":"text","arr":[1]}}'
    )
  });
  const data = await getStore();
  assert.deepEqual(Object.keys(data.puzzles), ['ok']);
  assert.equal(data.puzzles.ok.completed, true);
});

test('getStore resets an invalid archiveCache to null', async () => {
  for (const archiveCache of [
    { themes: 'nope', fetchedAt: 1 },
    { themes: [] },
    { themes: [], fetchedAt: 'yesterday' },
    []
  ]) {
    installStorage({ [STORAGE_KEY]: { archiveCache } });
    assert.equal((await getStore()).archiveCache, null, JSON.stringify(archiveCache));
  }
});

test('getStore falls back to defaults for non-object stored values', async () => {
  installStorage({ [STORAGE_KEY]: [1, 2] });
  assert.deepEqual(await getStore(), {
    settings: { ...DEFAULT_SETTINGS },
    puzzles: {},
    archiveCache: null
  });

  installStorage({ [STORAGE_KEY]: { settings: [] } });
  assert.deepEqual((await getStore()).settings, { ...DEFAULT_SETTINGS });
});

test('getStore rejects when the storage read fails', async () => {
  installStorage();
  const original = globalThis.chrome.storage.local.get;
  globalThis.chrome.storage.local.get = async () => {
    throw new Error('read failed');
  };
  try {
    await assert.rejects(() => getStore(), /read failed/);
  } finally {
    globalThis.chrome.storage.local.get = original;
  }
});

test('a failed write does not poison later updateStore calls', async () => {
  installStorage();
  const original = globalThis.chrome.storage.local.set;
  let failNext = true;
  globalThis.chrome.storage.local.set = async (values) => {
    if (failNext) {
      failNext = false;
      throw new Error('quota exceeded');
    }
    return original(values);
  };
  try {
    await assert.rejects(
      () => updateStore((data) => { data.puzzles.a = { key: 'a' }; }),
      /quota exceeded/
    );
    await updateStore((data) => { data.puzzles.b = { key: 'b' }; });
    assert.deepEqual(Object.keys((await getStore()).puzzles), ['b']);
  } finally {
    globalThis.chrome.storage.local.set = original;
  }
});

test('concurrent updateStore calls serialize their read-modify-write cycles', async () => {
  installStorage({ [STORAGE_KEY]: { puzzles: {} } });
  let active = 0;
  let maxActive = 0;

  const bump = (key) =>
    updateStore(async (data) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      data.puzzles[key] = { key };
      active -= 1;
    });

  await Promise.all([bump('a'), bump('b'), bump('c')]);
  assert.equal(maxActive, 1, 'mutators must never overlap');
  assert.deepEqual(Object.keys((await getStore()).puzzles).sort(), ['a', 'b', 'c']);
});
