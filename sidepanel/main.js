import {
  RADDLE_ORIGIN,
  analyzeClueLength,
  computeStats,
  explainClue,
  formatDuration,
  puzzleUrl,
  reconcileClues,
  sortCluesForDisplay,
  todayKey
} from '../shared/helpers.js';
import { getStore, updateStore } from '../shared/store.js';

const $ = (selector) => document.querySelector(selector);

let currentState = null;
let lastRecord = null;
let archiveThemes = null;
let stateQueue = Promise.resolve();
let noteSaveTimer = null;
let selectedRungIndex = null;
let selectedRungKey = null;
let rungSelectionPinned = false;
let rungNotesOpen = false;
let celebrationActive = false;

function systemColorScheme() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyColorScheme(scheme) {
  if (scheme === 'dark' || scheme === 'light') {
    document.documentElement.dataset.theme = scheme;
  }
}

/* ---------- tiny DOM helper ---------- */
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = String(value);
    else if (key === 'value') element.value = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      element.addEventListener(key.slice(2).toLowerCase(), value);
    } else {
      element.setAttribute(key, String(value));
    }
  }
  for (const child of children.flat()) {
    if (child == null) continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return element;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/* ---------- tabs ---------- */
function switchTab(name) {
  document.querySelectorAll('.tab').forEach((button) => {
    const selected = button.dataset.tab === name;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-selected', String(selected));
  });
  document.querySelectorAll('.view').forEach((view) => {
    view.classList.toggle('active', view.id === `view-${name}`);
  });
  if (name === 'archive') void renderArchive();
  if (name === 'stats') void renderStats();
  if (name === 'settings') void loadSettings();
}

/* ---------- page connection ---------- */
async function getRaddleTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && String(tab.url ?? '').startsWith(`${RADDLE_ORIGIN}/`)) return tab;
  return null;
}

async function askTabForState(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'RADDLE_GET_STATE' });
    return response?.payload ?? null;
  } catch (_) {
    return null;
  }
}

async function ensureContentScript(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['content/parser.js', 'content/index.js']
    });
    return true;
  } catch (error) {
    console.warn('[Raddle Companion] could not inject content script', error);
    return false;
  }
}

async function refreshState() {
  const tab = await getRaddleTab();
  if (!tab) {
    currentState = null;
    lastRecord = null;
    applyColorScheme(systemColorScheme());
    $('#connection').textContent = 'Open raddle.quest to begin';
    renderToday();
    return;
  }

  $('#connection').textContent = 'Connecting to raddle.quest…';
  let payload = await askTabForState(tab.id);

  // The tab may have been open before the extension was installed/reloaded.
  if (!payload) {
    const injected = await ensureContentScript(tab.id);
    if (injected) payload = await askTabForState(tab.id);
  }

  if (payload) {
    handleState(payload);
    return;
  }

  currentState = null;
  lastRecord = null;
  applyColorScheme(systemColorScheme());
  $('#connection').textContent = 'Could not connect — reload raddle.quest';
  renderToday();
}

function handleState(state) {
  const previousState = currentState;
  currentState = state;
  applyColorScheme(state.colorScheme ?? systemColorScheme());
  if (selectedRungKey !== state.key) {
    selectedRungKey = state.key;
    selectedRungIndex = null;
    rungSelectionPinned = false;
  }
  $('#connection').textContent = state.num
    ? `Tracking Raddle #${state.num}`
    : 'Tracking today’s puzzle';

  stateQueue = stateQueue
    .then(async () => {
      await mergeState(state, previousState);
      renderToday();
      await maybeCelebrate(state);
    })
    .catch((error) => console.warn('[Raddle Companion] merge failed', error));
}

async function mergeState(state, previousState) {
  await updateStore((data) => {
    const existing = data.puzzles[state.key] ?? {};
    const now = Date.now();
    const samePuzzle = previousState?.key === state.key;

    const previousRungs = previousState?.rungs ?? [];
    const solvedAnswers = samePuzzle
      ? (state.rungs ?? [])
          .filter(
            (rung) =>
              !rung.isAnchor &&
              rung.displayText &&
              !previousRungs.find((prev) => prev.index === rung.index)?.displayText
          )
          .map((rung) => rung.displayText)
      : [];

    const currentKeys = new Set((state.clues ?? []).map((clue) => clue.key));
    const vanishedKeys = samePuzzle
      ? (previousState.clues ?? []).filter((clue) => !currentKeys.has(clue.key)).map((clue) => clue.key)
      : [];

    const activeChanged = Boolean(
      samePuzzle && previousState.activeIndex !== state.activeIndex
    );

    const clues = reconcileClues({
      existing: existing.clues ?? {},
      current: state.clues ?? [],
      vanishedKeys,
      solvedAnswers,
      activeChanged,
      completed: Boolean(
        state.completed || existing.completed || existing.completedAt || existing.manuallyCompleted
      )
    });

    const rungs = (state.rungs ?? []).map((rung, index) => ({
      ...(existing.rungs?.[index] ?? {}),
      index,
      length: rung.length,
      typed: rung.typed,
      active: rung.active,
      isAnchor: rung.isAnchor,
      displayText: rung.displayText
    }));

    const alreadyCompleted = Boolean(
      existing.completed || existing.completedAt || existing.manuallyCompleted
    );
    const manuallyCompleted = Boolean(existing.manuallyCompleted);
    const completed = Boolean(state.completed || alreadyCompleted);

    data.puzzles[state.key] = {
      ...existing,
      key: state.key,
      num: state.num ?? existing.num ?? null,
      date: state.date ?? existing.date ?? null,
      theme: state.theme ?? existing.theme ?? null,
      themeSlug: state.themeSlug ?? existing.themeSlug ?? null,
      fromWord: state.fromWord ?? existing.fromWord ?? null,
      toWord: state.toWord ?? existing.toWord ?? null,
      direction: state.direction ?? existing.direction ?? 'down',
      activeIndex: state.activeIndex,
      rungCount: rungs.length,
      rungs,
      clues,
      completed,
      manuallyCompleted,
      startedAt: existing.startedAt ?? now,
      updatedAt: now,
      completedAt: completed ? (existing.completedAt ?? now) : null
    };
  });
}

/* ---------- today view ---------- */
async function renderToday() {
  const puzzleCard = $('#puzzle-card');
  const empty = $('#today-empty');
  const clueList = $('#clue-list');
  const rungTabs = $('#rung-tabs');
  const rungCurrent = $('#rung-current');

  if (!currentState) {
    lastRecord = null;
    clear(puzzleCard);
    clear(clueList);
    clear(rungTabs);
    clear(rungCurrent);
    $('#rung-card').classList.add('hidden');
    empty.classList.remove('hidden');
    empty.textContent = 'Open a Raddle puzzle on raddle.quest and this panel will fill in automatically.';
    return;
  }

  empty.classList.add('hidden');
  const data = await getStore();
  const record = data.puzzles[currentState.key];
  lastRecord = record ?? null;
  if (!record) return;

  ensureSelectedRung();
  rungNotesOpen = data.settings.rungNotesOpen !== false;
  $('#rung-card').classList.toggle('hidden', !rungNotesOpen);
  renderPuzzleCard(record);
  if (rungNotesOpen) renderRungScratchpad(record);
  renderClues(record, data.settings);
  updateTimer();
}

function renderPuzzleCard(record) {
  const card = $('#puzzle-card');
  clear(card);

  const meta = h('div', { class: 'puzzle-meta' });
  if (record.num) meta.append(h('span', { class: 'chip', text: `#${record.num}` }));
  if (record.date) meta.append(h('span', { class: 'chip', text: record.date }));
  if (record.theme) meta.append(h('span', { class: 'chip', text: record.theme }));
  meta.append(h('span', { class: 'chip', text: record.direction === 'up' ? 'solving ↑' : 'solving ↓' }));
  meta.append(h('span', { class: 'chip', text: record.completed ? 'quest complete 🏆' : 'on the trail ⚔' }));

  const markLabel = record.manuallyCompleted ? 'Unmark complete' : 'Mark complete';
  const markButton = h('button', {
    type: 'button',
    class: record.completed ? '' : 'primary',
    text: `🏆 ${markLabel}`,
    onclick: () => void toggleManualComplete()
  });
  const notesButton = h('button', {
    type: 'button',
    class: 'notes-toggle',
    'aria-expanded': String(rungNotesOpen),
    text: `🗺 Notes ${rungNotesOpen ? '▾' : '▸'}`,
    onclick: () => void toggleRungNotes()
  });
  const resetButton = h('button', {
    type: 'button',
    text: 'Reset local data',
    onclick: () => void resetPuzzle()
  });

  card.append(
    h(
      'div',
      { class: 'puzzle-title' },
      record.fromWord ?? '?',
      ' → ',
      record.toWord ?? '?'
    ),
    meta,
    h(
      'div',
      { class: 'status-row' },
      h('span', {}, `Hints pressed: ${record.hintClicks ?? 0}`),
      h('strong', { id: 'elapsed', text: '00:00' })
    ),
    h('div', { class: 'button-row' }, markButton, notesButton, resetButton)
  );
}

const CLUE_STATUS_ORDER = ['none', 'candidate', 'ruled', 'used'];
const CLUE_STATUS_LABELS = {
  none: 'Mark',
  candidate: 'Maybe',
  ruled: 'Crossed out',
  used: 'Used'
};
const CLUE_STATUS_ICONS = {
  none: '◇',
  candidate: '✦',
  ruled: '✕',
  used: '🏆'
};

function clueStatus(status, clueKey, pinned = false) {
  return h('button', {
    type: 'button',
    class: `clue-status status-${status}`,
    'data-clue-key': clueKey,
    ...(pinned ? { disabled: true } : {}),
    title: pinned ? 'Solved clue — pinned as used' : 'Click to change status',
    'aria-label': pinned
      ? 'Solved clue, pinned as used'
      : `Clue status: ${CLUE_STATUS_LABELS[status]}. Click to change.`,
    text: `${CLUE_STATUS_ICONS[status]} ${CLUE_STATUS_LABELS[status]}`
  });
}

function renderClues(record, settings = {}) {
  const container = $('#clue-list');
  const summary = $('#clue-summary');
  const lengthFilterEnabled = settings.lengthFilterEnabled !== false;
  const explanationsEnabled = settings.clueExplanationsEnabled !== false;
  clear(container);
  clear(summary);

  const entries = sortCluesForDisplay(Object.entries(record.clues ?? {}));
  if (!entries.length) {
    container.append(h('p', { class: 'hint', text: 'No clues detected.' }));
    return;
  }

  const selectedRung = getMiddleRungs().find((rung) => rung.index === selectedRungIndex);
  const targetLength = selectedRung?.length ?? null;
  const counts = { candidate: 0, ruled: 0, used: 0 };
  let ruledOutByLength = 0;
  let possibleByLength = 0;

  for (const [key, clue] of entries) {
    const status = clue.status ?? 'none';
    if (status in counts) counts[status] += 1;

    let verdict = null;
    if (lengthFilterEnabled && clue.pinned !== true && targetLength) {
      verdict = analyzeClueLength(clue.text, clue.currentWord, targetLength);
      if (verdict.fits === false) ruledOutByLength += 1;
      else if (verdict.fits === true) possibleByLength += 1;
    }

    const flag =
      verdict?.fits === false
        ? h('span', {
            class: 'clue-flag',
            title: `Expected ${verdict.reason}, but this rung needs ${targetLength}`,
            text: 'NOT THIS ONE'
          })
        : verdict?.fits === true
          ? h('span', {
              class: 'clue-flag possible',
              title: `Expected ${verdict.reason}, matching this rung`,
              text: 'COULD BE IT'
            })
          : null;

    const help = explanationsEnabled && clue.pinned !== true ? explainClue(clue.text) : null;
    const clueMain = h(
      'div',
      { class: 'clue-main' },
      h(
        'div',
        { class: `clue-text status-${status}${verdict?.fits === false ? ' impossible' : ''}` },
        clue.text,
        clue.answer ? h('strong', {}, ` → ${clue.answer}`) : null,
        flag
      )
    );
    if (help) {
      clueMain.append(
        h('div', { class: 'clue-help' }, h('strong', {}, `${help.label}: `), help.text, ' ', h('em', {}, help.example))
      );
    }

    container.append(
      h('div', { class: 'clue-row' }, clueMain, clueStatus(status, key, clue.pinned === true))
    );
  }

  const filterInput = h('input', { type: 'checkbox', id: 'length-filter' });
  filterInput.checked = lengthFilterEnabled;
  const explainInput = h('input', { type: 'checkbox', id: 'explain-toggle' });
  explainInput.checked = explanationsEnabled;

  summary.append(
    h('span', {}, [
      `${counts.candidate} maybe · ${counts.ruled} crossed out · ${counts.used} used`,
      possibleByLength ? ` · ${possibleByLength} could fit` : '',
      ruledOutByLength ? ` · ${ruledOutByLength} ruled out by length` : ''
    ].join('')),
    h('label', { class: 'filter-toggle' }, filterInput, h('span', { text: 'Filter by length' })),
    h('label', { class: 'filter-toggle' }, explainInput, h('span', { text: 'Explain clues' })),
    h('button', {
      type: 'button',
      text: 'Clear marks',
      onclick: () => void clearClueMarks()
    })
  );
}

async function clearClueMarks() {
  if (!currentState) return;
  if (!window.confirm('Clear unsolved clue marks? Solved clues will stay pinned as USED.')) return;
  await updateStore((data) => {
    const record = data.puzzles[currentState.key];
    if (!record) return;
    for (const clue of Object.values(record.clues ?? {})) {
      if (clue.pinned !== true) clue.status = 'none';
    }
    record.updatedAt = Date.now();
  });
  await renderToday();
}

function getMiddleRungs() {
  return (currentState?.rungs ?? []).filter((rung) => !rung.isAnchor && rung.index > 0);
}

function ensureSelectedRung() {
  const middle = getMiddleRungs();
  if (!middle.length) {
    selectedRungIndex = null;
    return;
  }
  if (!rungSelectionPinned || !middle.some((rung) => rung.index === selectedRungIndex)) {
    selectedRungIndex = middle.find((rung) => rung.active)?.index ?? middle[0].index;
    rungSelectionPinned = false;
  }
}

function renderRungScratchpad(record) {
  const tabs = $('#rung-tabs');
  const current = $('#rung-current');
  clear(tabs);
  clear(current);

  const middle = getMiddleRungs();
  if (!middle.length) {
    current.append(h('p', { class: 'hint', text: 'No intermediate rungs detected.' }));
    return;
  }

  ensureSelectedRung();

  for (const option of middle) {
    let status = 'open';
    if (option.displayText) status = 'solved';
    else if (option.active) status = 'current';

    tabs.append(
      h('button', {
        type: 'button',
        class: `rung-tab status-${status}${option.index === selectedRungIndex ? ' selected' : ''}`,
        title: `Rung ${option.index} · ${option.length ?? '?'} letters · ${status}`,
        'data-rung-index': option.index,
        text: String(option.index)
      })
    );
  }

  const rung = middle.find((option) => option.index === selectedRungIndex) ?? middle[0];
  selectedRungIndex = rung.index;
  const saved = record.rungs?.[rung.index] ?? {};
  const stateLabel = rung.displayText ? 'solved' : rung.active ? 'current' : 'open';

  current.append(
    h(
      'div',
      { class: 'rung-current-head' },
      h('span', {}, `Rung ${rung.index} · ${rung.length ?? '?'} letters`),
      h('span', { class: `rung-state status-${stateLabel}`, text: stateLabel })
    ),
    h('input', {
      type: 'text',
      value: saved.guess ?? '',
      placeholder: 'Candidate word',
      'data-rung': rung.index,
      'data-field': 'guess'
    }),
    h(
      'textarea',
      {
        placeholder: 'Notes for this rung…',
        'data-rung': rung.index,
        'data-field': 'note'
      },
      saved.note ?? ''
    ),
    h('div', { class: 'rung-actions' },
      h('button', {
        type: 'button',
        text: 'Follow current rung',
        onclick: () => {
          rungSelectionPinned = false;
          void renderToday();
        }
      })
    )
  );
}

function updateTimer() {
  const element = $('#elapsed');
  if (!element || !lastRecord?.startedAt) return;
  const end = lastRecord.completed && lastRecord.completedAt ? lastRecord.completedAt : Date.now();
  element.textContent = formatDuration(end - lastRecord.startedAt);
}

/* ---------- victory celebration ---------- */
const CONFETTI_COLORS = ['#fde68a', '#fbbf24', '#f472b6', '#8b5cf6', '#34d399', '#38bdf8', '#fb7185'];

function buildConfetti() {
  const container = $('#celebration-confetti');
  clear(container);
  for (let index = 0; index < 70; index += 1) {
    const piece = h('span', { class: 'confetti-piece' });
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = CONFETTI_COLORS[index % CONFETTI_COLORS.length];
    piece.style.animationDuration = `${2.4 + Math.random() * 2.2}s`;
    piece.style.animationDelay = `${Math.random() * 1.2}s`;
    piece.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 160)}px`);
    piece.style.setProperty('--spin', `${Math.round(360 + Math.random() * 1080)}deg`);
    if (index % 3 === 0) {
      piece.style.width = '7px';
      piece.style.height = '7px';
      piece.style.borderRadius = '50%';
    }
    container.append(piece);
  }
}

function showCelebration(record, data) {
  const overlay = $('#celebration');
  const stats = computeStats(data);
  const elapsed =
    record.completedAt && record.startedAt
      ? formatDuration(record.completedAt - record.startedAt)
      : '—';

  $('#celebration-title').textContent = `${record.fromWord ?? 'The ladder'} → ${record.toWord ?? 'victory'}`;
  $('#celebration-subtitle').textContent = `Raddle #${record.num ?? '?'} conquered in ${elapsed}.`;

  const statRow = $('#celebration-stats');
  clear(statRow);
  for (const [value, label] of [
    [String(stats.streak), 'day streak'],
    [String(record.hintClicks ?? 0), 'hints used'],
    [elapsed, 'quest time']
  ]) {
    statRow.append(
      h('div', { class: 'celebration-stat' }, h('b', { text: value }), h('span', { text: label }))
    );
  }

  buildConfetti();
  overlay.classList.remove('hidden');
  celebrationActive = true;
  $('#celebration-continue').focus();
}

function dismissCelebration() {
  if (!celebrationActive) return;
  $('#celebration').classList.add('hidden');
  clear($('#celebration-confetti'));
  celebrationActive = false;
}

async function maybeCelebrate(state) {
  if (!state?.completed || celebrationActive) return;
  const data = await getStore();
  if (data.settings.celebrationsEnabled === false) return;
  const record = data.puzzles[state.key];
  if (!record?.completed || record.celebratedAt) return;

  await updateStore((storeData) => {
    storeData.puzzles[state.key].celebratedAt = Date.now();
  });
  showCelebration(record, data);
}

async function toggleRungNotes() {
  const open = !rungNotesOpen;
  await updateStore((data) => {
    data.settings.rungNotesOpen = open;
  });
  await renderToday();
}

async function toggleManualComplete() {
  if (!currentState) return;
  await updateStore((data) => {
    const record = data.puzzles[currentState.key];
    if (!record) return;
    record.manuallyCompleted = !record.manuallyCompleted;
    record.completed = Boolean(record.manuallyCompleted || currentState.completed);
    if (record.completed && !record.completedAt) record.completedAt = Date.now();
    if (!record.completed) record.completedAt = null;
  });
  await renderToday();
  if ($('#view-stats').classList.contains('active')) await renderStats();
}

async function resetPuzzle() {
  if (!currentState) return;
  if (!window.confirm('Clear notes, clue marks, and progress for this puzzle?')) return;
  await updateStore((data) => {
    delete data.puzzles[currentState.key];
  });
  await mergeState(currentState);
  await renderToday();
}

/* ---------- archive ---------- */
function puzzleDateFromMetadata(puzzle) {
  const [year, month] = String(puzzle.month ?? '').split('-');
  const day = String(puzzle.slug ?? '').match(/^(\d{2})/)?.[1] ?? '01';
  return year && month ? `${year}-${month}-${day}` : null;
}

async function loadArchive() {
  const cached = (await getStore()).archiveCache;
  if (cached && Date.now() - cached.fetchedAt < 7 * 24 * 60 * 60 * 1000 && cached.themes) {
    return cached.themes;
  }

  const response = await fetch(`${RADDLE_ORIGIN}/data/theme-manifest.json`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const json = await response.json();

  const themes = Object.entries(json?.themes ?? {}).map(([slug, theme]) => ({
    slug,
    name: theme.name ?? slug,
    about: theme.about ?? '',
    count: theme.count ?? theme.puzzles?.length ?? 0,
    linkURL: theme.linkURL ?? null,
    linkText: theme.linkText ?? 'Read more',
    puzzles: (theme.puzzles ?? []).map((puzzle) => ({
      num: puzzle.num,
      fromWord: puzzle.fromWord,
      toWord: puzzle.toWord,
      date: puzzleDateFromMetadata(puzzle)
    }))
  }));
  themes.sort((a, b) => (b.puzzles[0]?.num ?? 0) - (a.puzzles[0]?.num ?? 0));

  await updateStore((data) => {
    data.archiveCache = { fetchedAt: Date.now(), themes };
  });
  return themes;
}

async function renderArchive() {
  const list = $('#archive-list');
  if (archiveThemes) {
    renderThemeList();
    return;
  }
  list.textContent = 'Loading archive metadata…';
  try {
    archiveThemes = await loadArchive();
    renderThemeList();
  } catch (error) {
    list.textContent = `Could not load archive: ${error.message}`;
  }
}

function renderThemeList() {
  const list = $('#archive-list');
  const query = $('#archive-search').value.trim().toLowerCase();
  clear(list);

  const matched = (archiveThemes ?? []).filter((theme) => {
    if (!query) return true;
    const haystack = [
      theme.name,
      theme.about,
      ...theme.puzzles.flatMap((puzzle) => [
        String(puzzle.num ?? ''),
        puzzle.fromWord ?? '',
        puzzle.toWord ?? ''
      ])
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });

  list.append(
    h('p', {
      class: 'hint',
      text: `Showing ${Math.min(matched.length, 150)} of ${matched.length} themes · metadata only, no answers`
    })
  );

  for (const theme of matched.slice(0, 150)) {
    const themeCard = h(
      'div',
      { class: 'theme' },
      h('h4', {}, `${theme.name} · ${theme.count}`)
    );
    if (theme.about) themeCard.append(h('p', { class: 'theme-about', text: theme.about }));
    if (theme.linkURL) {
      themeCard.append(
        h('a', {
          class: 'meta-link',
          href: theme.linkURL,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: theme.linkText
        })
      );
    }
    for (const puzzle of theme.puzzles) {
      if (!puzzle.date) continue;
      themeCard.append(
        h(
          'a',
          { class: 'puzzle-link', href: puzzleUrl(puzzle.date), target: '_blank', rel: 'noopener noreferrer' },
          h('span', {}, `#${puzzle.num} ${puzzle.fromWord ?? '?'} → ${puzzle.toWord ?? '?'}`),
          h('span', {}, puzzle.date)
        )
      );
    }
    list.append(themeCard);
  }
}

/* ---------- stats ---------- */
async function renderStats() {
  const data = await getStore();
  const stats = computeStats(data);
  const grid = $('#stats-grid');
  clear(grid);

  const cards = [
    ['🏆 Quests complete', String(stats.completed)],
    ['🔥 Day streak', String(stats.streak)],
    ['⏱ Avg. quest time', stats.averageMs ? formatDuration(stats.averageMs) : '—'],
    ['✨ Hint-free wins', String(stats.hintFree)],
    ['📝 Notes & marks', String(stats.notes)],
    ['🗺️ Puzzles tracked', String(Object.keys(data.puzzles ?? {}).length)]
  ];
  for (const [label, value] of cards) {
    grid.append(
      h('div', { class: 'stat' }, h('div', { class: 'stat-value', text: value }), h('div', { class: 'stat-label', text: label }))
    );
  }

  const recent = $('#recent-list');
  clear(recent);
  const completed = Object.values(data.puzzles ?? {})
    .filter((record) => record.completed || record.manuallyCompleted)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
    .slice(0, 10);

  if (!completed.length) {
    recent.append(h('p', { class: 'hint', text: 'No solves recorded yet.' }));
    return;
  }
  for (const record of completed) {
    const date = record.date ?? todayKey();
    recent.append(
      h(
        'div',
        { class: 'recent-item' },
        h('a', {
          href: puzzleUrl(date),
          target: '_blank',
          rel: 'noopener noreferrer',
          text: `#${record.num ?? '?'} ${record.fromWord ?? '?'} → ${record.toWord ?? '?'}`
        }),
        h('span', {
          text: record.completedAt
            ? formatDuration(record.completedAt - (record.startedAt ?? record.completedAt))
            : '—'
        })
      )
    );
  }
}

/* ---------- settings ---------- */
function updateStreakHint() {
  const hint = $('#streak-hint');
  if (!hint) return;
  const needsReminder = $('#streak-alerts')?.checked && !$('#reminder-enabled')?.checked;
  hint.textContent = needsReminder
    ? 'Turn on the daily reminder to receive streak alerts. A day counts only when its puzzle is completed (or marked complete).'
    : 'Uses your reminder time. A day counts only when its puzzle is completed (or marked complete).';
}

async function loadSettings() {
  const data = await getStore();
  $('#reminder-enabled').checked = Boolean(data.settings.reminderEnabled);
  $('#reminder-time').value = data.settings.reminderTime ?? '20:00';
  $('#track-hints').checked = data.settings.trackHints !== false;
  $('#streak-alerts').checked = Boolean(data.settings.streakAlertsEnabled);
  $('#celebrations-enabled').checked = data.settings.celebrationsEnabled !== false;
  updateStreakHint();
}

function sendReminderSettings() {
  void chrome.runtime.sendMessage({
    type: 'RADDLE_SET_REMINDER',
    enabled: $('#reminder-enabled').checked,
    time: $('#reminder-time').value
  });
}

async function exportData() {
  const data = await getStore();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: `raddle-companion-${todayKey()}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function importData(file) {
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || typeof parsed !== 'object' || !parsed.puzzles) {
      throw new Error('Not a Raddle Companion export');
    }
    await updateStore((data) => {
      data.settings = { ...data.settings, ...(parsed.settings ?? {}) };
      data.puzzles = { ...data.puzzles, ...parsed.puzzles };
    });
    const settings = (await getStore()).settings;
    void chrome.runtime.sendMessage({
      type: 'RADDLE_SET_REMINDER',
      enabled: settings.reminderEnabled,
      time: settings.reminderTime
    });
    await loadSettings();
    await renderToday();
    window.alert('Import complete.');
  } catch (error) {
    window.alert(`Import failed: ${error.message}`);
  }
}

/* ---------- wiring ---------- */
document.querySelectorAll('.tab').forEach((button) => {
  button.addEventListener('click', () => switchTab(button.dataset.tab));
});

$('#clue-list').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-clue-key]');
  if (!(button instanceof HTMLButtonElement) || !currentState) return;
  const key = button.dataset.clueKey;

  void updateStore((data) => {
    const record = data.puzzles[currentState.key];
    if (!record) return;
    record.clues ??= {};
    record.clues[key] ??= {};
    const current = record.clues[key].status ?? 'none';
    const nextIndex = (CLUE_STATUS_ORDER.indexOf(current) + 1) % CLUE_STATUS_ORDER.length;
    record.clues[key].status = CLUE_STATUS_ORDER[nextIndex];
    record.updatedAt = Date.now();
  }).then(() => renderToday());
});

$('#clue-summary').addEventListener('change', (event) => {
  const id = event.target?.id;
  if (id !== 'length-filter' && id !== 'explain-toggle') return;
  const enabled = event.target.checked;
  const key = id === 'length-filter' ? 'lengthFilterEnabled' : 'clueExplanationsEnabled';
  void updateStore((data) => {
    data.settings[key] = enabled;
  }).then(() => renderToday());
});

$('#rung-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-rung-index]');
  if (!(button instanceof HTMLButtonElement)) return;
  selectedRungIndex = Number(button.dataset.rungIndex);
  rungSelectionPinned = true;
  void renderToday();
});

$('#rung-current').addEventListener('input', (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  if (field.dataset.rung === undefined || !currentState) return;
  clearTimeout(noteSaveTimer);
  const rungIndex = Number(field.dataset.rung);
  const name = field.dataset.field;
  const value = field.value;
  noteSaveTimer = setTimeout(() => {
    void updateStore((data) => {
      const record = data.puzzles[currentState.key];
      if (!record) return;
      record.rungs ??= [];
      record.rungs[rungIndex] ??= {};
      record.rungs[rungIndex][name] = value;
      record.updatedAt = Date.now();
    });
  }, 200);
});

$('#archive-search').addEventListener('input', () => {
  if (archiveThemes) renderThemeList();
});

$('#reminder-enabled').addEventListener('change', () => {
  updateStreakHint();
  sendReminderSettings();
});
$('#reminder-time').addEventListener('change', sendReminderSettings);
$('#streak-alerts').addEventListener('change', async (event) => {
  const enabled = event.target.checked;
  await updateStore((data) => {
    data.settings.streakAlertsEnabled = enabled;
    if (enabled && !data.settings.reminderEnabled) data.settings.reminderEnabled = true;
  });
  await loadSettings();
  sendReminderSettings();
});
$('#track-hints').addEventListener('change', (event) => {
  void updateStore((data) => {
    data.settings.trackHints = event.target.checked;
  });
});
$('#celebrations-enabled').addEventListener('change', (event) => {
  void updateStore((data) => {
    data.settings.celebrationsEnabled = event.target.checked;
  });
});

$('#celebration-continue').addEventListener('click', dismissCelebration);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') dismissCelebration();
});

$('#export-data').addEventListener('click', () => void exportData());
$('#import-data').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', (event) => {
  void importData(event.target.files?.[0]);
  event.target.value = '';
});
$('#clear-data').addEventListener('click', () => {
  if (!window.confirm('Delete all notes, stats, and settings stored by Raddle Companion?')) return;
  void chrome.storage.local.remove('raddleCompanion.v1').then(() => {
    currentState = null;
    lastRecord = null;
    archiveThemes = null;
    void chrome.runtime.sendMessage({ type: 'RADDLE_SET_REMINDER', enabled: false });
    void loadSettings();
    void renderToday();
    void renderStats();
  });
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'RADDLE_STATE' && message.payload) handleState(message.payload);
});

chrome.tabs.onActivated.addListener(() => void refreshState());
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') void refreshState();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes['raddleCompanion.v1']) return;
  if ($('#view-stats').classList.contains('active')) void renderStats();
});

setInterval(updateTimer, 1000);

applyColorScheme(systemColorScheme());
void loadSettings();
void refreshState();
