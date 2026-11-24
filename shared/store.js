import { DEFAULT_SETTINGS, STORAGE_KEY, defaultData } from './helpers.js';

export async function getStore() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result?.[STORAGE_KEY];
  if (!stored) return defaultData();
  return {
    ...defaultData(),
    ...stored,
    settings: { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) },
    puzzles: stored.puzzles ?? {}
  };
}

export async function setStore(data) {
  await chrome.storage.local.set({ [STORAGE_KEY]: data });
}

export async function updateStore(mutator) {
  const data = await getStore();
  const result = await mutator(data);
  await setStore(data);
  return result;
}

export async function getSettings() {
  return (await getStore()).settings;
}

export async function getPuzzleRecord(key) {
  return (await getStore()).puzzles?.[key] ?? null;
}
