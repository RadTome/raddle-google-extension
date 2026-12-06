import test from 'node:test';
import assert from 'node:assert/strict';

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
    alarms: []
  };
  const listeners = {};
  const channel = (name) => ({ addListener(fn) { listeners[name] = fn; } });
  let queryImpl = async () => [];
  let storageImpl = async () => ({});
  let notifyImpl = async () => {};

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
      onInstalled: channel('installed'),
      onStartup: channel('startup'),
      onMessage: channel('message'),
      getURL: (value) => `chrome-extension://test/${value}`,
      sendMessage: async () => ({})
    },
    alarms: {
      clear: async () => {},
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
        set: async () => {},
        remove: async () => {}
      }
    }
  };

  return {
    calls,
    listeners,
    setQuery(fn) { queryImpl = fn; },
    setStorage(fn) { storageImpl = fn; },
    setNotify(fn) { notifyImpl = fn; },
    reset() {
      for (const key of ['create', 'updateTab', 'updateWindow', 'openPanel', 'setPanelBehavior', 'query', 'alarms']) {
        calls[key] = [];
      }
      storageImpl = async () => ({});
      notifyImpl = async () => {};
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
