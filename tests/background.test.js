import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, todayKey } from '../shared/helpers.js';

// Lightweight service-worker simulation. The worker registers its listeners at
// import time, so install a single mocked chrome API first and then drive the
// captured action.onClicked listener.
function installChrome() {
  const calls = {
    create: [],
    updateTab: [],
    updateWindow: [],
    openPanel: [],
    setPanelBehavior: [],
    alarms: [],
    alarmClear: [],
    notifications: []
  };
  const listeners = {};
  const channel = (name) => ({ addListener(fn) { listeners[name] = fn; } });
  let queryImpl = async () => [];
  const storageRecord = {};
  const defaultStorageGet = async (keys) => {
    if (typeof keys === 'string') {
      return Object.prototype.hasOwnProperty.call(storageRecord, keys)
        ? { [keys]: storageRecord[keys] }
        : {};
    }
    return { ...storageRecord };
  };
  let storageImpl = defaultStorageGet;
  const defaultNotify = async (...args) => { calls.notifications.push(args); };
  let notifyImpl = defaultNotify;

  globalThis.chrome = {
    sidePanel: {
      setPanelBehavior: async (value) => { calls.setPanelBehavior.push(value); },
      open: async (value) => { calls.openPanel.push(value); },
      onOpened: channel('sidePanelOpened')
    },
    action: { onClicked: channel('actionClicked') },
    tabs: {
      query: async (...args) => { calls.query = (calls.query ?? []).concat([args]); return queryImpl(); },
      create: async (value) => { calls.create.push(value); return { id: 100 + calls.create.length }; },
      update: async (...args) => { calls.updateTab.push(args); return {}; }
    },
    windows: {
      update: async (...args) => { calls.updateWindow.push(args); return {}; }
    },
    runtime: {
      id: 'test-extension',
      onInstalled: channel('installed'),
      onStartup: channel('startup'),
      onMessage: channel('message'),
      getURL: (value) => `chrome-extension://test/${value}`,
      sendMessage: async () => ({})
    },
    alarms: {
      clear: async (...args) => { calls.alarmClear.push(args); },
      create: async (...args) => { calls.alarms.push(args); },
      onAlarm: channel('alarm')
    },
    notifications: {
      create: async (...args) => notifyImpl(...args),
      onClicked: channel('notificationClicked')
    },
    storage: {
      local: {
        get: async (...args) => storageImpl(...args),
        set: async (values) => { Object.assign(storageRecord, values); },
        remove: async (keys) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete storageRecord[key];
        }
      }
    }
  };

  return {
    calls,
    listeners,
    storageRecord,
    seedStorage(values) { Object.assign(storageRecord, values); },
    setQuery(fn) { queryImpl = fn; },
    setStorage(fn) { storageImpl = fn; },
    setNotify(fn) { notifyImpl = fn; },
    reset() {
      for (const key of Object.keys(calls)) calls[key] = [];
      for (const key of Object.keys(storageRecord)) delete storageRecord[key];
      storageImpl = defaultStorageGet;
      notifyImpl = defaultNotify;
    }
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

const harness = installChrome();
await import('../background/service-worker.js');
const onClicked = harness.listeners.actionClicked;

test('an existing raddle tab is focused rather than duplicated', async () => {
  harness.reset();
  harness.setQuery(async () => [
    { id: 7, windowId: 10, url: 'https://raddle.quest/2026/11/22' }
  ]);

  onClicked({ id: 1, windowId: 10 });
  await flush();

  assert.equal(harness.calls.create.length, 0);
  assert.deepEqual(harness.calls.updateWindow[0], [10, { focused: true }]);
  assert.equal(harness.calls.updateTab[0][0], 7);
  assert.equal(harness.calls.openPanel.length, 1);
});

test('concurrent tab creation requests create exactly one tab', async () => {
  harness.reset();
  let releaseQueries;
  const queriesHeld = new Promise((resolve) => { releaseQueries = resolve; });

  // Hold every tab query open until both clicks have been dispatched, so the
  // two calls genuinely overlap in the same service-worker turn.
  harness.setQuery(async () => {
    await queriesHeld;
    return [];
  });

  const tab = { id: 1, windowId: 10 };
  onClicked(tab);
  onClicked(tab);
  releaseQueries();
  await flush();

  assert.equal(harness.calls.openPanel.length, 2, 'the harness must dispatch two clicks');
  assert.equal(
    harness.calls.create.length,
    1,
    'concurrent focusOrCreateRaddleTab calls must create exactly one tab'
  );
});

test('sequential action click then sidePanel.onOpened creates one tab while navigation is pending', async () => {
  harness.reset();
  const liveTabs = [{ id: 1, windowId: 10, url: 'https://example.com/' }];
  harness.setQuery(async () => liveTabs);

  const originalCreate = globalThis.chrome.tabs.create;
  globalThis.chrome.tabs.create = async (value) => {
    const created = await originalCreate(value);
    // Simulate Chrome right after tabs.create resolves: url is still "" and pendingUrl is set.
    liveTabs.push({
      id: created.id,
      windowId: value.windowId,
      active: true,
      url: '',
      pendingUrl: 'https://raddle.quest/'
    });
    return created;
  };

  try {
    onClicked({ id: 1, windowId: 10 });
    await flush();
    // Side panel finishes loading moments later and Chrome fires sidePanel.onOpened.
    harness.listeners.sidePanelOpened({ windowId: 10 });
    await flush();

    assert.equal(
      harness.calls.create.length,
      1,
      'sidePanel.onOpened must reuse the pending tab instead of opening a second tab'
    );
  } finally {
    globalThis.chrome.tabs.create = originalCreate;
  }
});

test('reminder notification click focuses an existing raddle tab instead of opening a duplicate', async () => {
  harness.reset();
  harness.setQuery(async () => [
    { id: 42, windowId: 10, active: false, url: 'https://raddle.quest/' }
  ]);

  harness.listeners.notificationClicked('raddle-daily-reminder');
  await flush();

  assert.equal(harness.calls.create.length, 0);
  assert.deepEqual(harness.calls.updateWindow[0], [10, { focused: true }]);
  assert.deepEqual(harness.calls.updateTab[0], [42, { active: true }]);
});

test('a failed notification still re-arms tomorrow’s reminder', async () => {
  harness.reset();
  harness.setStorage(async () => ({
    'raddleCompanion.v1': {
      settings: { reminderEnabled: true, reminderTime: '20:00' },
      puzzles: {}
    }
  }));
  harness.setNotify(async () => { throw new Error('notifications unavailable'); });

  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    harness.listeners.alarm({ name: 'raddle-daily-reminder' });
    await flush();
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(harness.calls.alarms.length, 1, 'the one-shot alarm must be re-armed');
  assert.equal(typeof harness.calls.alarms[0][1].when, 'number');
  assert.equal(warnings.length, 1, 'the failed notification must still be logged');
});

test('RADDLE_SET_REMINDER persists settings and arms the alarm', async () => {
  harness.reset();
  harness.listeners.message(
    { type: 'RADDLE_SET_REMINDER', enabled: true, time: '07:30' },
    { id: 'test-extension' }
  );
  await flush();

  const stored = harness.storageRecord['raddleCompanion.v1'];
  assert.equal(stored.settings.reminderEnabled, true);
  assert.equal(stored.settings.reminderTime, '07:30');
  assert.equal(harness.calls.alarms.length, 1);
  assert.equal(harness.calls.alarms[0][0], 'raddle-daily-reminder');
  assert.equal(typeof harness.calls.alarms[0][1].when, 'number');
});

test('RADDLE_SET_REMINDER keeps the previous time when the new one is invalid', async () => {
  harness.reset();
  harness.seedStorage({
    'raddleCompanion.v1': { settings: { reminderEnabled: false, reminderTime: '07:30' }, puzzles: {} }
  });
  harness.listeners.message(
    { type: 'RADDLE_SET_REMINDER', enabled: true, time: '25:00' },
    { id: 'test-extension' }
  );
  await flush();
  assert.equal(harness.storageRecord['raddleCompanion.v1'].settings.reminderTime, '07:30');
});

test('RADDLE_SET_REMINDER ignores a non-boolean enabled flag', async () => {
  harness.reset();
  harness.listeners.message(
    { type: 'RADDLE_SET_REMINDER', enabled: 'false', time: '07:30' },
    { id: 'test-extension' }
  );
  await flush();
  assert.equal(harness.calls.alarms.length, 0);
  assert.equal(harness.storageRecord['raddleCompanion.v1'], undefined);
});

test('disabling the reminder clears the alarm', async () => {
  harness.reset();
  harness.seedStorage({
    'raddleCompanion.v1': { settings: { reminderEnabled: true, reminderTime: '07:30' }, puzzles: {} }
  });
  harness.listeners.message({ type: 'RADDLE_SET_REMINDER', enabled: false }, { id: 'test-extension' });
  await flush();
  assert.deepEqual(harness.calls.alarmClear, [['raddle-daily-reminder']]);
  assert.equal(harness.calls.alarms.length, 0);
});

test('RADDLE_HINT_CLICK increments the puzzle hint counter', async () => {
  harness.reset();
  for (let index = 0; index < 2; index += 1) {
    harness.listeners.message({ type: 'RADDLE_HINT_CLICK', key: '42' }, { id: 'test-extension' });
    await flush();
  }
  assert.equal(harness.storageRecord['raddleCompanion.v1'].puzzles['42'].hintClicks, 2);
});

test('RADDLE_HINT_CLICK ignores bad keys and disabled hint tracking', async () => {
  harness.reset();
  for (const key of ['', 'x'.repeat(201), 42, '__proto__', 'constructor', 'prototype']) {
    harness.listeners.message({ type: 'RADDLE_HINT_CLICK', key }, { id: 'test-extension' });
  }
  await flush();
  assert.deepEqual(harness.storageRecord['raddleCompanion.v1']?.puzzles ?? {}, {});

  harness.seedStorage({ 'raddleCompanion.v1': { settings: { trackHints: false }, puzzles: {} } });
  harness.listeners.message({ type: 'RADDLE_HINT_CLICK', key: '42' }, { id: 'test-extension' });
  await flush();
  assert.equal(harness.storageRecord['raddleCompanion.v1'].puzzles['42'], undefined);
});

test('messages from another extension are ignored', async () => {
  harness.reset();
  harness.listeners.message({ type: 'RADDLE_HINT_CLICK', key: '42' }, { id: 'other-extension' });
  await flush();
  assert.equal(harness.storageRecord['raddleCompanion.v1'], undefined);
});

test('onInstalled and onStartup arm the stored reminder', async () => {
  harness.reset();
  harness.seedStorage({
    'raddleCompanion.v1': { settings: { reminderEnabled: true, reminderTime: '06:15' }, puzzles: {} }
  });
  harness.listeners.installed();
  await flush();
  assert.equal(harness.calls.alarms.length, 1);
  harness.listeners.startup();
  await flush();
  assert.equal(harness.calls.alarms.length, 2);
});

test('an unrelated alarm is ignored', async () => {
  harness.reset();
  harness.listeners.alarm({ name: 'some-other-alarm' });
  await flush();
  assert.equal(harness.calls.alarms.length, 0);
});

test('the daily reminder reports an at-risk streak', async () => {
  harness.reset();
  const yesterday = addDays(todayKey(), -1);
  harness.seedStorage({
    'raddleCompanion.v1': {
      settings: { reminderEnabled: true, reminderTime: '20:00', streakAlertsEnabled: true },
      puzzles: { a: { date: yesterday, completed: true } }
    }
  });
  harness.listeners.alarm({ name: 'raddle-daily-reminder' });
  await flush();

  const [id, options] = harness.calls.notifications[0];
  assert.equal(id, 'raddle-daily-reminder');
  assert.match(options.title, /streak is at risk/);
  assert.equal(harness.calls.alarms.length, 1, 'the alarm is re-armed');
});
