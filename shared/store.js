import {
  DEFAULT_SETTINGS,
  STORAGE_KEY,
  UNSAFE_KEYS,
  defaultData,
  isRecord
} from './helpers.js';

// Writers in this JS realm share a chain so their read-modify-write cycles
// cannot interleave. The panel and service worker are separate realms, so the
// chain alone is not enough: the Web Locks API (available in extension pages
// and workers) serializes the whole read-modify-write across realms. Where
// Web Locks is unavailable (e.g. Node tests) the chain still applies.
let writeQueue = Promise.resolve();

const STORE_LOCK = 'raddle-companion-store';

function withStoreLock(task) {
  const locks = globalThis.navigator?.locks;
  return typeof locks?.request === 'function' ? locks.request(STORE_LOCK, task) : task();
}

function normalizeStored(stored) {
  const base = defaultData();
  if (!isRecord(stored)) return base;

  const settings = isRecord(stored.settings) ? stored.settings : {};
  const puzzles = {};
  for (const [key, record] of Object.entries(isRecord(stored.puzzles) ? stored.puzzles : {})) {
    if (UNSAFE_KEYS.has(key)) continue;
    if (isRecord(record)) puzzles[key] = record;
  }

  const cache = stored.archiveCache;
  const archiveCache =
    isRecord(cache) && Array.isArray(cache.themes) && Number.isFinite(cache.fetchedAt)
      ? { fetchedAt: cache.fetchedAt, themes: cache.themes }
      : null;

  return {
    ...base,
    ...stored,
    settings: { ...DEFAULT_SETTINGS, ...settings },
    puzzles,
    archiveCache
  };
}

export async function getStore() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  return normalizeStored(result?.[STORAGE_KEY]);
}

export async function setStore(data) {
  await chrome.storage.local.set({ [STORAGE_KEY]: normalizeStored(data) });
}

/**
 * Serialize read-modify-write cycles so two quick changes (clue mark + note
 * timer, panel merge + background hint click) cannot clobber each other.
 */
export function updateStore(mutator) {
  const task = writeQueue.then(() =>
    withStoreLock(async () => {
      const data = await getStore();
      const result = await mutator(data);
      await setStore(data);
      return result;
    })
  );
  writeQueue = task.catch(() => {});
  return task;
}

/** Clear all companion data after everything already queued has been written. */
export function clearStore() {
  const task = writeQueue.then(() =>
    withStoreLock(() => chrome.storage.local.remove(STORAGE_KEY))
  );
  // The remove itself joins the queue, so writes scheduled afterwards land
  // after it rather than resurrecting the cleared data.
  writeQueue = task.catch(() => {});
  return task;
}

export async function getSettings() {
  return (await getStore()).settings;
}

export async function getPuzzleRecord(key) {
  return (await getStore()).puzzles?.[key] ?? null;
}
