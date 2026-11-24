/* Mock Chrome APIs for store screenshot captures. Not part of the extension. */
(() => {
  'use strict';

  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') || 'today';
  const completed = mode === 'celebration';

  const now = Date.now();
  const startedAt = now - 2 * 60 * 60 * 1000 - 51 * 60 * 1000;
  const completedAt = now - 3 * 60 * 1000;

  const lengths = [7, 4, 4, 8, 3, 4, 4, 4, 3, 4, 8, 5, 4];
  const anchors = { 0: 'WELL', 12: 'COME' };
  const solvedWords = {
    1: 'DONE', 2: 'BONE', 3: 'SKELETON', 4: 'KEY',
    5: 'RING', 6: 'WING', 7: 'WINE'
  };
  if (completed) {
    solvedWords[8] = 'ARIVE';
    solvedWords[9] = 'THERE';
    solvedWords[10] = 'WELCOME';
    solvedWords[11] = 'THANK';
  }

  const rungs = lengths.map((length, index) => {
    const displayText = anchors[index] ?? solvedWords[index] ?? null;
    return {
      index,
      length,
      displayText,
      typed: '',
      active: index === 8 && !completed,
      isAnchor: index === 0 || index === 12,
      editable: index === 8 && !completed
    };
  });

  const pendingTexts = [
    '________ WINE is more likely to stain',
    'Double a letter in WINE and reverse it to get a mammal',
    'Drop the last letter from WINE to arrive',
    'Kind of WINE seen around Christmas',
    'WINE named after something in space'
  ];
  const pendingStatuses = ['candidate', 'none', 'none', 'ruled', 'none'];
  const clues = pendingTexts.map((text, index) => ({
    key: text.replace('WINE', '^'),
    text,
    currentWord: 'WINE',
    status: pendingStatuses[index],
    order: index
  }));

  const usedClues = [
    ['WELL _____, one option for a hamburger', 'DONE'],
    ['Change one letter in DONE to get something you might give a dog', 'BONE'],
    ['A framework of BONEs', 'SKELETON'],
    ['A SKELETON _____ can open many doors', 'KEY'],
    ['A KEY _____ holds many KEYs', 'RING'],
    ['Change one letter in RING to get part of a bird', 'WING'],
    ['Change one letter in WING to get a kind of drink', 'WINE']
  ];
  usedClues.forEach(([text, answer], index) => {
    const word = text.match(/[A-Z]{3,}/)?.[0] ?? 'WELL';
    clues.push({
      key: text.replace(word, '^'),
      text: `${text} → ${answer}`,
      currentWord: word,
      status: 'used',
      pinned: true,
      answer,
      solvedAt: now - (usedClues.length - index) * 60000,
      order: index
    });
  });

  const settings = {
    reminderEnabled: true,
    reminderTime: '20:00',
    trackHints: true,
    streakAlertsEnabled: true,
    lengthFilterEnabled: true,
    clueExplanationsEnabled: true,
    rungNotesOpen: false,
    celebrationsEnabled: true
  };

  const puzzleRecord = {
    key: '637',
    num: 637,
    date: '2026-11-23',
    theme: 'Thank You',
    themeSlug: 'thank-you',
    fromWord: 'WELL',
    toWord: 'COME',
    direction: 'down',
    activeIndex: completed ? -1 : 8,
    rungCount: rungs.length,
    rungs,
    clues: Object.fromEntries(clues.map((clue) => [clue.key, clue])),
    completed,
    manuallyCompleted: false,
    startedAt,
    updatedAt: now,
    completedAt: completed ? completedAt : null,
    hintClicks: 1
  };

  if (mode === 'stats') {
    puzzleRecord.completed = true;
    puzzleRecord.manuallyCompleted = true;
    puzzleRecord.completedAt = now - 30 * 60 * 1000;
  }

  const themes = [{
    slug: 'thank-you',
    name: 'Thank You',
    about: 'A week of puzzles about gratitude, thanks, and the words we use to show it.',
    count: 7,
    linkURL: null,
    linkText: '',
    puzzles: [
      { num: 637, fromWord: 'WELL', toWord: 'COME', date: '2026-11-23' },
      { num: 636, fromWord: 'GRATEFUL', toWord: 'THANKS', date: '2026-11-22' },
      { num: 635, fromWord: 'APPRECIATE', toWord: 'PRAISE', date: '2026-11-21' }
    ]
  }, {
    slug: 'fifty',
    name: 'Fifty',
    about: 'For no reason at all, this week is about the number 50.',
    count: 10,
    linkURL: null,
    linkText: '',
    puzzles: [
      { num: 627, fromWord: 'TIN', toWord: 'FOIL', date: '2026-11-13' },
      { num: 626, fromWord: 'DIG', toWord: 'LET', date: '2026-11-12' }
    ]
  }];

  let storeData = {
    settings,
    puzzles: { 637: puzzleRecord },
    archiveCache: { fetchedAt: now, themes }
  };

  if (mode === 'stats') {
    storeData.puzzles['636'] = {
      key: '636',
      num: 636,
      date: '2026-11-22',
      fromWord: 'TIN',
      toWord: 'FOIL',
      completed: true,
      manuallyCompleted: true,
      startedAt: now - 26 * 60 * 60 * 1000,
      completedAt: now - 25 * 60 * 60 * 1000,
      hintClicks: 0,
      rungs: {},
      clues: {}
    };
  }

  const state = {
    key: '637',
    num: 637,
    date: '2026-11-23',
    theme: 'Thank You',
    themeSlug: 'thank-you',
    fromWord: 'WELL',
    toWord: 'COME',
    direction: 'down',
    activeIndex: completed ? -1 : 8,
    rungs,
    clues: pendingTexts.map((text, index) => ({
      key: text.replace('WINE', '^'),
      text,
      currentWord: 'WINE',
      order: index
    })),
    completed,
    url: 'https://raddle.quest/2026/11/23',
    colorScheme: 'dark'
  };

  const STORAGE_KEY = 'raddleCompanion.v1';
  const noopEvent = { addListener() {}, removeListener() {} };

  globalThis.chrome = {
    storage: {
      local: {
        async get(_keys) {
          return { [STORAGE_KEY]: storeData };
        },
        async set(items) {
          if (items?.[STORAGE_KEY]) storeData = items[STORAGE_KEY];
          else storeData = { ...storeData, ...items };
        },
        async remove(keys) {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete storeData[key];
        }
      },
      onChanged: noopEvent
    },
    tabs: {
      async query() {
        return [{ id: 1, windowId: 1, active: true, url: state.url }];
      },
      async sendMessage() {
        return { type: 'RADDLE_STATE', payload: state };
      },
      onActivated: noopEvent,
      onUpdated: noopEvent
    },
    runtime: {
      async sendMessage() {},
      onMessage: noopEvent,
      onInstalled: noopEvent,
      onStartup: noopEvent,
      getURL: (path) => `../${path}`
    },
    sidePanel: {
      async setPanelBehavior() {},
      async open() {},
      onOpened: noopEvent
    },
    scripting: { async executeScript() {} },
    alarms: { async create() {}, async clear() {}, onAlarm: noopEvent },
    notifications: { async create() {}, onClicked: noopEvent },
    action: { onClicked: noopEvent },
    windows: { async update() {} }
  };

  globalThis.__STORE_MODE__ = mode;
  globalThis.__STORE_STATE__ = state;
})();
