import {
  CLUE_STATUS_ORDER,
  RADDLE_ORIGIN,
  STORAGE_KEY,
  analyzeClueFit,
  computeStats,
  describeAnagramQuery,
  explainClue,
  findRevealedClueKey,
  formatDuration,
  formatRungTarget,
  isRecord,
  isValidPuzzleState,
  pickRaddleTab,
  previewClueTransform,
  primaryTabLabel,
  puzzleUrl,
  reconcileClues,
  sanitizeImportedData,
  sortCluesForDisplay,
  todayKey
} from '../shared/helpers.js';
import { buildAnagramIndex, findAnagrams } from '../shared/anagrams.js';
import { clearStore, getStore, updateStore } from '../shared/store.js';

const $ = (selector) => document.querySelector(selector);

let currentState = null;
let lastRecord = null;
let archiveThemes = null;
let archivePromise = null;
let anagramIndex = null;
let anagramIndexPromise = null;
let anagramIndexError = null;
const expandedAnagrams = new Set();
let trackedTabId = null;

async function loadAnagramIndex() {
  if (anagramIndex) return anagramIndex;
  if (anagramIndexPromise) return anagramIndexPromise;
  anagramIndexError = null;
  anagramIndexPromise = (async () => {
    try {
      const url = chrome.runtime.getURL('public/data/words.txt');
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      anagramIndex = buildAnagramIndex(await res.text());
      return anagramIndex;
    } catch (error) {
      anagramIndexError = error?.message || 'Could not load word list.';
      return null;
    } finally {
      anagramIndexPromise = null;
    }
  })();
  return anagramIndexPromise;
}
// Every mutation/rendering task runs through one chain so renders cannot be
// stale and quick clicks cannot interleave their store writes.
let stateQueue = Promise.resolve();
let uiGeneration = 0;
let clearing = false;
const pendingRungEdits = new Map();
let noteSaveTimer = null;

function enqueue(task) {
  const epoch = uiGeneration;
  const run = stateQueue.then(() => {
    // Check at execution time too: state messages arriving mid-clear must not
    // write data the user just asked to delete.
    if (clearing || epoch !== uiGeneration) return undefined;
    return task();
  });
  stateQueue = run.catch((error) => console.warn('[Raddle Companion] task failed', error));
  return run;
}

/** Fire-and-forget work that should log, never reject silently. */
function soft(task) {
  return Promise.resolve(task).catch((error) => console.warn('[Raddle Companion]', error));
}

/** Persist all pending scratchpad edits; captured per puzzle, never by currentState. */
async function flushRungEdits() {
  clearTimeout(noteSaveTimer);
  noteSaveTimer = null;
  const edits = [...pendingRungEdits.values()];
  pendingRungEdits.clear();
  if (!edits.length) return;
  await updateStore((data) => {
    for (const { key, rungIndex, field, value } of edits) {
      const record = data.puzzles[key];
      if (!record) continue;
      if (!Array.isArray(record.rungs)) record.rungs = [];
      if (!isRecord(record.rungs[rungIndex])) record.rungs[rungIndex] = {};
      record.rungs[rungIndex][field] = value;
      record.updatedAt = Date.now();
    }
  });
}

function scheduleRungEdit(key, rungIndex, field, value) {
  if (clearing) return;
  pendingRungEdits.set(`${key}|${rungIndex}|${field}`, { key, rungIndex, field, value });
  clearTimeout(noteSaveTimer);
  noteSaveTimer = setTimeout(() => void enqueue(flushRungEdits), 200);
}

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
  if (name === 'archive') soft(renderArchive());
  if (name === 'stats') soft(renderStats());
  if (name === 'settings') soft(loadSettings());
}

/* ---------- page connection ---------- */
async function getRaddleTab() {
  const tabs = await chrome.tabs.query({});
  if (!tabs.length) return null;
  let windowId;
  try {
    windowId = (await chrome.windows?.getCurrent?.())?.id;
  } catch (_) {
    // Window lookup is optional; pickRaddleTab falls back to the first tab.
  }
  return pickRaddleTab(tabs, windowId);
}

async function askTabForState(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'RADDLE_GET_STATE' });
    return { connected: true, payload: response?.payload ?? null };
  } catch (_) {
    return { connected: false, payload: null };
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

function updatePrimaryTabLabel(state) {
  const tab = $('.tab[data-tab="today"]');
  if (tab) tab.textContent = primaryTabLabel(state);
}

function clearTrackedState(connectionText) {
  const stateAtRequest = currentState;
  void enqueue(async () => {
    // A newer state arrived while this clear was queued: keep it.
    if (currentState !== stateAtRequest) return;
    currentState = null;
    lastRecord = null;
    applyColorScheme(systemColorScheme());
    updatePrimaryTabLabel(null);
    $('#connection').textContent = connectionText;
    await renderToday();
  });
}

async function refreshState() {
  const tab = await getRaddleTab();
  if (!tab) {
    trackedTabId = null;
    clearTrackedState('Open raddle.quest to begin');
    return;
  }

  trackedTabId = tab.id ?? null;
  $('#connection').textContent = 'Connecting to raddle.quest…';
  if (!tab.url && tab.pendingUrl) return;
  let response = await askTabForState(tab.id);

  // The tab may have been open before the extension was installed/reloaded.
  if (!response.connected) {
    const injected = await ensureContentScript(tab.id);
    if (trackedTabId !== tab.id) return;
    if (injected) response = await askTabForState(tab.id);
  }
  if (trackedTabId !== tab.id) return;

  if (response.payload && isValidPuzzleState(response.payload)) {
    handleState(response.payload);
    return;
  }
  if (response.connected) {
    // The content script answered, there is just no (readable) puzzle here.
    clearTrackedState(
      response.payload ? 'Could not read the puzzle on this page' : 'Open a puzzle on raddle.quest'
    );
    return;
  }
  clearTrackedState('Could not connect — reload raddle.quest');
}

function handleState(state) {
  if (clearing || !isValidPuzzleState(state)) return;
  const previousState = currentState;
  currentState = state;
  applyColorScheme(state.colorScheme ?? systemColorScheme());
  updatePrimaryTabLabel(state);
  if (selectedRungKey !== state.key) {
    selectedRungKey = state.key;
    selectedRungIndex = null;
    rungSelectionPinned = false;
  }
  $('#connection').textContent = state.num
    ? `Tracking Raddle #${state.num}`
    : primaryTabLabel(state) === 'Today'
      ? 'Tracking today’s puzzle'
      : 'Tracking archive puzzle';

  void enqueue(async () => {
    await mergeState(state, previousState);
    await renderToday();
    await maybeCelebrate(state);
  });
}

async function mergeState(state, previousState) {
  await updateStore((data) => {
    const existing = data.puzzles[state.key] ?? {};
    const now = Date.now();
    const samePuzzle = previousState?.key === state.key;
    const incomingRungs = Array.isArray(state.rungs) ? state.rungs : [];
    const incomingClues = Array.isArray(state.clues) ? state.clues : [];

    const previousRungs = previousState?.rungs ?? [];
    const newlySolved = samePuzzle
      ? incomingRungs.filter(
          (rung) =>
            !rung.isAnchor &&
            rung.displayText &&
            !previousRungs.find((prev) => prev.index === rung.index)?.displayText
        )
      : [];

    const currentKeys = new Set(incomingClues.map((clue) => clue.key));
    const vanished = samePuzzle
      ? (previousState.clues ?? []).filter((clue) => !currentKeys.has(clue.key))
      : [];

    // Answers and vanished clues are zipped by position, but the site sorts
    // clues by text, not rung order, so pair only a single clue with a single
    // solved rung. Everything else is left to the rewrite-based cleanup.
    const unambiguous = vanished.length === 1 && newlySolved.length === 1;
    const vanishedKeys = unambiguous ? vanished.map((clue) => clue.key) : [];
    const solvedAnswers = unambiguous ? newlySolved.map((rung) => rung.displayText) : [];

    // Compare only against the last *real* active index persisted for this
    // puzzle: a -1 broadcast during a site re-render must not mask the next
    // genuine advance (either direction, since upward puzzles move to lower
    // indices), and reading from storage avoids races across puzzle switches.
    const activeIndex = state.activeIndex;
    const previousActive = Number.isInteger(existing.lastActiveIndex)
      ? existing.lastActiveIndex
      : -1;
    const activeChanged = Boolean(
      Number.isInteger(activeIndex) &&
        activeIndex >= 0 &&
        previousActive >= 0 &&
        activeIndex !== previousActive
    );
    const siteCompleted = Boolean(state.completed);

    // A hint masks the green word in every wrong clue, so a fresh panel has no
    // stored word to measure against. Recover it from the visible previous rung
    // (downward puzzles) to keep the length filter working after a hint.
    const sourceWord =
      state.direction === 'up' ? null : (incomingRungs[activeIndex - 1]?.displayText ?? null);
    const currentClues = sourceWord
      ? incomingClues.map((clue) =>
          clue.currentWord?.trim() ? clue : { ...clue, currentWord: sourceWord }
        )
      : incomingClues;

    const existingClues = isRecord(existing.clues) ? existing.clues : {};
    // A transient empty bank (site re-render, or all clues moved under "Used
    // clues") must not drop the player's marks. On completion, run the cleanup.
    const shouldReconcile =
      currentClues.length > 0 || !Object.keys(existingClues).length || siteCompleted;
    const clues = shouldReconcile
      ? reconcileClues({
          existing: existingClues,
          current: currentClues,
          vanishedKeys,
          solvedAnswers,
          activeChanged,
          siteCompleted
        })
      : existingClues;

    // Keep stored rungs the site has not reported (yet): a partial parse must
    // not erase per-rung notes.
    const existingRungs = Array.isArray(existing.rungs) ? existing.rungs : [];
    const rungs = [];
    const rungCount = Math.max(incomingRungs.length, existingRungs.length);
    for (let index = 0; index < rungCount; index += 1) {
      const prior = isRecord(existingRungs[index]) ? existingRungs[index] : {};
      const rung = incomingRungs[index];
      rungs[index] = rung
        ? {
            ...prior,
            index,
            length: rung.length,
            typed: rung.typed,
            active: rung.active,
            isAnchor: rung.isAnchor,
            displayText: rung.displayText
          }
        : prior;
    }

    const alreadyCompleted = Boolean(
      existing.completed || existing.completedAt || existing.manuallyCompleted
    );
    const manuallyCompleted = Boolean(existing.manuallyCompleted);
    const completed = Boolean(state.completed || alreadyCompleted);
    // First sighting of an already-finished puzzle: keep startedAt null (so it
    // is excluded from average solve time) and mark it celebrated so the
    // victory overlay does not replay for a solve the panel never watched.
    const firstObservation = Object.keys(existing).length === 0;
    const observedAlreadyCompleted = firstObservation && Boolean(state.completed);
    const startedAt =
      existing.startedAt !== undefined ? existing.startedAt : observedAlreadyCompleted ? null : now;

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
      startedAt,
      updatedAt: now,
      completedAt: completed ? (existing.completedAt ?? now) : null,
      lastActiveIndex:
        Number.isInteger(activeIndex) && activeIndex >= 0
          ? activeIndex
          : (existing.lastActiveIndex ?? null),
      celebratedAt: existing.celebratedAt ?? (observedAlreadyCompleted ? now : undefined)
    };
  });
}

/* ---------- today view ---------- */
async function renderToday() {
  // Persist anything typed since the last debounce before rebuilding inputs.
  await flushRungEdits();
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
    clear($('#clue-summary'));
    $('#rung-card').classList.add('hidden');
    empty.classList.remove('hidden');
    empty.textContent = 'Open a Raddle puzzle on raddle.quest and this panel will fill in automatically.';
    return;
  }

  empty.classList.add('hidden');
  const data = await getStore();
  const record = data.puzzles[currentState.key];
  lastRecord = record ?? null;
  if (!record) {
    clear(puzzleCard);
    clear(clueList);
    clear(rungTabs);
    clear(rungCurrent);
    $('#rung-card').classList.add('hidden');
    clear($('#clue-summary'));
    return;
  }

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
    onclick: () => void enqueue(toggleManualComplete)
  });
  const notesButton = h('button', {
    type: 'button',
    class: 'notes-toggle',
    'aria-expanded': String(rungNotesOpen),
    text: `🗺 Notes ${rungNotesOpen ? '▾' : '▸'}`,
    onclick: () => void enqueue(toggleRungNotes)
  });
  const resetButton = h('button', {
    type: 'button',
    text: 'Reset local data',
    onclick: () => void enqueue(resetPuzzle)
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

function clueStatus(status, clueKey, pinned = false, puzzleKey = null) {
  return h('button', {
    type: 'button',
    class: `clue-status status-${status}`,
    'data-clue-key': clueKey,
    ...(puzzleKey ? { 'data-puzzle-key': puzzleKey } : {}),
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
  const previewEnabled = settings.cluePreviewEnabled !== false;
  clear(container);
  clear(summary);

  const entries = sortCluesForDisplay(Object.entries(record.clues ?? {}));
  if (!entries.length) {
    container.append(h('p', { class: 'hint', text: 'No clues detected.' }));
    return;
  }

  const revealedKey = findRevealedClueKey(record.clues ?? {});
  const selectedRung = getMiddleRungs().find((rung) => rung.index === selectedRungIndex);
  const targetLength = selectedRung?.length ?? null;
  const targetLabel = formatRungTarget(selectedRung);
  const counts = { candidate: 0, ruled: 0, used: 0 };
  let ruledOut = 0;
  let possibleByLength = 0;

  for (const [key, clue] of entries) {
    if (!clue || typeof clue !== 'object' || Array.isArray(clue)) continue;
    const status = clue.status ?? 'none';
    const revealed = key === revealedKey;
    if (status in counts) counts[status] += 1;

    let verdict = null;
    if (lengthFilterEnabled && clue.pinned !== true) {
      verdict = analyzeClueFit(clue.text, clue.currentWord, targetLength, key);
      if (verdict.fits === false) ruledOut += 1;
      else if (verdict.fits === true) possibleByLength += 1;
    }

    const flag =
      verdict?.fits === false
        ? h('span', {
            class: 'clue-flag',
            title:
              verdict.kind === 'length'
                ? `Expected ${verdict.reason}, but this rung needs ${targetLabel ?? targetLength}`
                : verdict.reason,
            text: 'NOT THIS ONE'
          })
        : verdict?.fits === true
          ? h('span', {
              class: 'clue-flag possible',
              title: `Expected ${verdict.reason}, matching this rung`,
              text: 'COULD BE IT'
            })
          : null;

    const preview =
      previewEnabled && clue.pinned !== true && verdict?.fits !== false
        ? previewClueTransform(clue.text, clue.currentWord, key)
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
        flag,
        revealed
          ? h('span', {
              class: 'clue-flag hint',
              title: 'The hint revealed this as the correct clue',
              text: 'HINT: THIS ONE'
            })
          : null
      )
    );
    if (preview) {
      clueMain.append(
        h(
          'div',
          { class: 'clue-preview' },
          h('strong', {}, 'Preview: '),
          h('code', { text: preview.result }),
          h('span', { text: ` (${preview.note})` })
        )
      );
    }
    if (help) {
      clueMain.append(
        h('div', { class: 'clue-help' }, h('strong', {}, `${help.label}: `), help.text, ' ', h('em', {}, help.example))
      );
    }

    const anagramQuery =
      clue.pinned !== true && verdict?.fits !== false
        ? describeAnagramQuery(clue.text, clue.currentWord, key)
        : null;
    if (anagramQuery) {
      const anagramId = `${record.key}::${key}::${clue.currentWord ?? ''}::${targetLength ?? ''}`;
      const isExpanded = expandedAnagrams.has(anagramId);
      const wrap = h(
        'div',
        { class: 'clue-anagrams' },
        h('button', {
          type: 'button',
          class: 'anagram-toggle',
          'data-anagram-id': anagramId,
          'aria-expanded': String(isExpanded),
          text: isExpanded ? 'Hide anagrams' : 'Show anagrams'
        })
      );
      if (isExpanded) {
        const resultsBox = h('div', { class: 'anagram-results' });
        if (anagramIndexError) {
          resultsBox.append(h('span', { class: 'anagram-more', text: `Word list error: ${anagramIndexError}` }));
        } else if (!anagramIndex) {
          resultsBox.append(h('span', { class: 'anagram-more', text: 'Loading word list…' }));
        } else {
          const res = findAnagrams(anagramQuery, anagramIndex, { targetLength, limit: 60 });
          if (res.total === 0) {
            resultsBox.append(
              h('span', { class: 'anagram-more', text: `No English words found (${res.label}).` })
            );
          } else {
            const chips = h('div', { class: 'anagram-chips' });
            for (const word of res.words) {
              chips.append(h('code', { class: 'anagram-word', text: word }));
            }
            resultsBox.append(chips);
            if (res.total > res.words.length) {
              resultsBox.append(
                h('div', {
                  class: 'anagram-more',
                  text: `(${res.total} total; showing first ${res.words.length})`
                })
              );
            }
          }
        }
        wrap.append(resultsBox);
      }
      clueMain.append(wrap);
    }

    container.append(
      h(
        'div',
        { class: `clue-row${revealed ? ' revealed' : ''}` },
        clueMain,
        clueStatus(status, key, clue.pinned === true, record.key)
      )
    );
  }

  const filterInput = h('input', { type: 'checkbox', id: 'length-filter' });
  filterInput.checked = lengthFilterEnabled;
  const explainInput = h('input', { type: 'checkbox', id: 'explain-toggle' });
  explainInput.checked = explanationsEnabled;
  const previewInput = h('input', { type: 'checkbox', id: 'preview-toggle' });
  previewInput.checked = previewEnabled;

  summary.append(
    selectedRung
      ? h(
          'div',
          { class: 'clue-target' },
          `Rung ${selectedRung.index} target: `,
          h('strong', {}, targetLabel ?? '?')
        )
      : null,
    h('span', {}, [
      `${counts.candidate} maybe · ${counts.ruled} crossed out · ${counts.used} used`,
      possibleByLength ? ` · ${possibleByLength} could fit` : '',
      ruledOut ? ` · ${ruledOut} ruled out` : '',
      revealedKey ? ' · 1 clue revealed by hint' : ''
    ].join('')),
    h('label', { class: 'filter-toggle' }, filterInput, h('span', { text: 'Filter by length' })),
    h('label', { class: 'filter-toggle' }, explainInput, h('span', { text: 'Explain clues' })),
    h('label', { class: 'filter-toggle' }, previewInput, h('span', { text: 'Preview letters' })),
    h('button', {
      type: 'button',
      text: 'Clear marks',
      onclick: () => void enqueue(clearClueMarks)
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
      if (clue && typeof clue === 'object' && clue.pinned !== true) clue.status = 'none';
    }
    record.updatedAt = Date.now();
  });
  expandedAnagrams.clear();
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
  // Rebuilding the fields on every state message must not steal the caret.
  const active = document.activeElement;
  const focusedField =
    active && current.contains(active) && active.dataset?.field
      ? {
          puzzleKey: active.dataset.puzzleKey ?? null,
          rung: active.dataset.rung,
          field: active.dataset.field,
          value: typeof active.value === 'string' ? active.value : null,
          start: active.selectionStart,
          end: active.selectionEnd
        }
      : null;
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
        title: `Rung ${option.index} · ${formatRungTarget(option) ?? '? letters'} · ${status}`,
        'data-rung-index': option.index,
        text: String(option.index)
      })
    );
  }

  const rung = middle.find((option) => option.index === selectedRungIndex) ?? middle[0];
  selectedRungIndex = rung.index;
  const saved = record.rungs?.[rung.index] ?? {};
  const live =
    focusedField &&
    focusedField.puzzleKey === record.key &&
    Number(focusedField.rung) === rung.index
      ? focusedField
      : null;
  // Use the live field value: a keystroke landing while the store write is in
  // flight must not be replaced by the older snapshot read from storage.
  const guess = live?.field === 'guess' && live.value !== null ? live.value : (saved.guess ?? '');
  const note = live?.field === 'note' && live.value !== null ? live.value : (saved.note ?? '');
  const stateLabel = rung.displayText ? 'solved' : rung.active ? 'current' : 'open';

  current.append(
    h(
      'div',
      { class: 'rung-current-head' },
      h('span', {}, `Rung ${rung.index} · ${formatRungTarget(rung) ?? '? letters'}`),
      h('span', { class: `rung-state status-${stateLabel}`, text: stateLabel })
    ),
    h('input', {
      type: 'text',
      value: guess,
      placeholder: 'Candidate word',
      'data-puzzle-key': record.key,
      'data-rung': rung.index,
      'data-field': 'guess'
    }),
    h(
      'textarea',
      {
        placeholder: 'Notes for this rung…',
        'data-puzzle-key': record.key,
        'data-rung': rung.index,
        'data-field': 'note'
      },
      note
    ),
    h('div', { class: 'rung-actions' },
      h('button', {
        type: 'button',
        text: 'Follow current rung',
        onclick: () => void enqueue(async () => {
          rungSelectionPinned = false;
          await renderToday();
        })
      })
    )
  );

  if (live) {
    const replacement = current.querySelector(
      `[data-rung="${live.rung}"][data-field="${live.field}"]`
    );
    if (replacement) {
      replacement.focus();
      if (Number.isInteger(live.start)) {
        try {
          replacement.setSelectionRange(live.start, live.end);
        } catch (_) {
          // setSelectionRange is unsupported on some input types.
        }
      }
    }
  }
}

function updateTimer() {
  const element = $('#elapsed');
  if (!element || !lastRecord?.startedAt) return;
  const end = lastRecord.completed && lastRecord.completedAt ? lastRecord.completedAt : Date.now();
  element.textContent = formatDuration(end - lastRecord.startedAt);
}

/* ---------- victory celebration ---------- */
const CELEBRATION_PALETTE = [
  '#fde68a',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#34d399',
  '#38bdf8',
  '#fb7185',
  '#ffffff'
];

let celebrationRaf = null;
let celebrationCleanup = null;

function stopCelebrationCanvas() {
  if (celebrationRaf !== null) {
    cancelAnimationFrame(celebrationRaf);
    celebrationRaf = null;
  }
  if (celebrationCleanup) {
    celebrationCleanup();
    celebrationCleanup = null;
  }
  const canvas = $('#celebration-canvas');
  const ctx = canvas?.getContext?.('2d');
  if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function startCelebrationCanvas() {
  stopCelebrationCanvas();
  const canvas = $('#celebration-canvas');
  const ctx = canvas?.getContext?.('2d');
  if (!canvas || !ctx) return;

  let width = 0;
  let height = 0;
  let dpr = 1;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, rect.width || window.innerWidth || 360);
    height = Math.max(1, rect.height || window.innerHeight || 640);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const pickColor = () => CELEBRATION_PALETTE[Math.floor(Math.random() * CELEBRATION_PALETTE.length)];
  const rockets = [];
  const sparks = [];
  const confetti = [];

  const spawnConfettiCannon = (originX, baseAngle, count) => {
    for (let i = 0; i < count; i += 1) {
      const angle = baseAngle + (Math.random() - 0.5) * 0.72;
      const speed = 5.5 + Math.random() * 8.5;
      confetti.push({
        x: originX,
        y: height + 4,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        w: 6 + Math.random() * 5,
        h: 9 + Math.random() * 6,
        color: pickColor(),
        phase: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.22,
        tilt: Math.random() * Math.PI * 2,
        tiltSpeed: 0.08 + Math.random() * 0.14,
        life: 1
      });
    }
  };

  const explodeRocket = (x, y, primary, secondary) => {
    const outerCount = 46;
    for (let i = 0; i < outerCount; i += 1) {
      const angle = (Math.PI * 2 * i) / outerCount + (Math.random() - 0.5) * 0.12;
      const speed = 2.4 + Math.random() * 4.2;
      sparks.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color: i % 4 === 0 ? '#ffffff' : primary,
        size: 1.6 + Math.random() * 1.6,
        alpha: 1,
        decay: 0.014 + Math.random() * 0.012,
        twinkle: Math.random() > 0.45
      });
    }
    const innerCount = 22;
    for (let i = 0; i < innerCount; i += 1) {
      const angle = (Math.PI * 2 * i) / innerCount + Math.random() * 0.2;
      const speed = 1.0 + Math.random() * 1.8;
      sparks.push({
        x,
        y,
        px: x,
        py: y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        color: secondary,
        size: 1.5 + Math.random() * 1.2,
        alpha: 1,
        decay: 0.018 + Math.random() * 0.012,
        twinkle: true
      });
    }
  };

  const launchRocket = (targetYRatio = 0.16 + Math.random() * 0.28) => {
    if (sparks.length > 420) return;
    const x = width * (0.16 + Math.random() * 0.68);
    const primary = pickColor();
    const secondary = pickColor();
    rockets.push({
      x,
      y: height + 8,
      vx: (Math.random() - 0.5) * 1.6,
      vy: -(7.5 + Math.random() * 3.2),
      targetY: height * targetYRatio,
      primary,
      secondary,
      trail: []
    });
  };

  if (reducedMotion) {
    explodeRocket(width * 0.28, height * 0.24, '#fde68a', '#f472b6');
    explodeRocket(width * 0.72, height * 0.28, '#38bdf8', '#a78bfa');
    for (const s of sparks) {
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x + s.vx * 14, s.y + s.vy * 14, s.size, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  // Opening salvo: dual side confetti cannons + twin firework rockets.
  spawnConfettiCannon(width * 0.1, -Math.PI / 2.65, 42);
  spawnConfettiCannon(width * 0.9, -Math.PI + Math.PI / 2.65, 42);
  launchRocket(0.2);
  setTimeout(() => celebrationActive && launchRocket(0.26), 240);
  setTimeout(() => celebrationActive && launchRocket(0.18), 520);

  let lastRocketAt = performance.now();
  let nextRocketDelay = 850;

  const tick = (now) => {
    if (!celebrationActive) return;

    ctx.clearRect(0, 0, width, height);

    if (now - lastRocketAt >= nextRocketDelay) {
      launchRocket();
      lastRocketAt = now;
      nextRocketDelay = 680 + Math.random() * 520;
    }

    // Rockets ascending with glowing comet trails.
    for (let i = rockets.length - 1; i >= 0; i -= 1) {
      const r = rockets[i];
      r.trail.push({ x: r.x, y: r.y });
      if (r.trail.length > 8) r.trail.shift();
      r.x += r.vx;
      r.y += r.vy;
      r.vy += 0.08;

      for (let t = 0; t < r.trail.length; t += 1) {
        const pt = r.trail[t];
        ctx.globalAlpha = ((t + 1) / r.trail.length) * 0.65;
        ctx.fillStyle = r.primary;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(r.x, r.y, 2.4, 0, Math.PI * 2);
      ctx.fill();

      if (r.y <= r.targetY || r.vy >= -1.2) {
        explodeRocket(r.x, r.y, r.primary, r.secondary);
        rockets.splice(i, 1);
      }
    }

    // Firework burst sparks with drag, gravity, and twinkle.
    for (let i = sparks.length - 1; i >= 0; i -= 1) {
      const s = sparks[i];
      s.px = s.x;
      s.py = s.y;
      s.vx *= 0.965;
      s.vy = s.vy * 0.965 + 0.045;
      s.x += s.vx;
      s.y += s.vy;
      s.alpha -= s.decay;

      if (s.alpha <= 0.02) {
        sparks.splice(i, 1);
        continue;
      }

      const flicker = s.twinkle && Math.random() > 0.72 ? 0.35 : 1;
      ctx.globalAlpha = s.alpha * flicker;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(s.px, s.py);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
    }

    // Fluttering 3D-tumbling confetti ribbons.
    for (let i = confetti.length - 1; i >= 0; i -= 1) {
      const c = confetti[i];
      c.vx *= 0.985;
      c.vy = Math.min(c.vy + 0.16, 4.2);
      c.phase += c.spin;
      c.tilt += c.tiltSpeed;
      c.x += c.vx + Math.sin(c.phase) * 0.75;
      c.y += c.vy;

      if (c.y > height + 24) {
        confetti.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.phase);
      ctx.scale(1, Math.cos(c.tilt));
      ctx.globalAlpha = 0.92;
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }

    ctx.globalAlpha = 1;
    celebrationRaf = requestAnimationFrame(tick);
  };

  window.addEventListener('resize', resize);
  celebrationCleanup = () => window.removeEventListener('resize', resize);
  celebrationRaf = requestAnimationFrame(tick);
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

  overlay.classList.remove('hidden');
  celebrationActive = true;
  startCelebrationCanvas();
  $('#celebration-continue').focus();
}

function dismissCelebration() {
  if (!celebrationActive) return;
  celebrationActive = false;
  stopCelebrationCanvas();
  $('#celebration').classList.add('hidden');
}

async function maybeCelebrate(state) {
  if (!state?.completed || celebrationActive) return;
  const data = await getStore();
  const record = data.puzzles[state.key];
  if (!record?.completed || record.celebratedAt) return;

  // Mark it seen even when the setting is off, so re-enabling does not replay
  // a celebration for an already-celebrated puzzle.
  await updateStore((storeData) => {
    const stored = storeData.puzzles[state.key];
    if (stored && !stored.celebratedAt) stored.celebratedAt = Date.now();
  });
  if (data.settings.celebrationsEnabled === false) return;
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
  for (const [id, edit] of pendingRungEdits) {
    if (edit.key === currentState.key) pendingRungEdits.delete(id);
  }
  if (!pendingRungEdits.size) {
    clearTimeout(noteSaveTimer);
    noteSaveTimer = null;
  }
  await updateStore((data) => {
    delete data.puzzles[currentState.key];
  });
  await mergeState(currentState);
  await renderToday();
}

/* ---------- archive ---------- */
/** Only allow ordinary https links from the remote manifest into this page. */
function safeExternalUrl(value) {
  try {
    const url = new URL(String(value ?? ''));
    return url.protocol === 'https:' ? url.href : null;
  } catch (_) {
    return null;
  }
}

function puzzleDateFromMetadata(puzzle) {
  const [year, month] = String(puzzle.month ?? '').split('-');
  const day = String(puzzle.slug ?? '').match(/^(\d{2})(?=-|$)/)?.[1] ?? '01';
  return /^\d{4}$/.test(year) && /^\d{2}$/.test(month) ? `${year}-${month}-${day}` : null;
}

async function loadArchive() {
  const cached = (await getStore()).archiveCache;
  if (cached && Date.now() - cached.fetchedAt < 7 * 24 * 60 * 60 * 1000 && cached.themes) {
    return cached.themes;
  }

  const response = await fetch(`${RADDLE_ORIGIN}/data/theme-manifest.json`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000)
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > 2_000_000) throw new Error('Archive manifest too large');
  const json = JSON.parse(text);
  const rawThemes = json?.themes;
  if (!rawThemes || typeof rawThemes !== 'object' || Array.isArray(rawThemes)) {
    throw new Error('Unexpected archive manifest');
  }

  const themes = Object.entries(rawThemes)
    .slice(0, 5000)
    .map(([slug, value]) => {
      const theme = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      const puzzles = Array.isArray(theme.puzzles) ? theme.puzzles.slice(0, 2000) : [];
      return {
        slug,
        name: typeof theme.name === 'string' ? theme.name : slug,
        about: typeof theme.about === 'string' ? theme.about : '',
        count: Number.isFinite(theme.count) ? theme.count : puzzles.length,
        linkURL: safeExternalUrl(theme.linkURL),
        linkText: typeof theme.linkText === 'string' ? theme.linkText : 'Read more',
        puzzles: puzzles.map((puzzle) => {
          const p = puzzle && typeof puzzle === 'object' && !Array.isArray(puzzle) ? puzzle : {};
          return {
            num: p.num,
            fromWord: typeof p.fromWord === 'string' ? p.fromWord : null,
            toWord: typeof p.toWord === 'string' ? p.toWord : null,
            date: puzzleDateFromMetadata(p)
          };
        })
      };
    });
  themes.sort((a, b) => (b.puzzles[0]?.num ?? 0) - (a.puzzles[0]?.num ?? 0));

  try {
    await updateStore((data) => {
      data.archiveCache = { fetchedAt: Date.now(), themes };
    });
  } catch (error) {
    // A full or failing cache must not hide a successfully fetched archive.
    console.warn('[Raddle Companion] could not cache the archive manifest', error);
  }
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
    // Share one request when the user switches tabs during the first fetch.
    archivePromise ??= loadArchive();
    archiveThemes = await archivePromise;
    renderThemeList();
  } catch (error) {
    list.textContent = `Could not load archive: ${error.message}`;
  } finally {
    archivePromise = null;
  }
}

function renderThemeList() {
  const list = $('#archive-list');
  const query = $('#archive-search').value.trim().toLowerCase();
  clear(list);

  const matched = (archiveThemes ?? []).filter((theme) => {
    if (!query) return true;
    const puzzles = Array.isArray(theme?.puzzles) ? theme.puzzles : [];
    const haystack = [
      theme?.name ?? '',
      theme?.about ?? '',
      ...puzzles.flatMap((puzzle) => [
        String(puzzle?.num ?? ''),
        puzzle?.fromWord ?? '',
        puzzle?.toWord ?? ''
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
    // Revalidate cached links too — an old poisoned cache must stay harmless.
    const link = safeExternalUrl(theme.linkURL);
    if (link) {
      themeCard.append(
        h('a', {
          class: 'meta-link',
          href: link,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: theme.linkText
        })
      );
    }
    for (const puzzle of Array.isArray(theme.puzzles) ? theme.puzzles : []) {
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
  soft(chrome.runtime.sendMessage({
    type: 'RADDLE_SET_REMINDER',
    enabled: $('#reminder-enabled').checked,
    time: $('#reminder-time').value
  }));
}

async function exportData() {
  const data = await getStore();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: `raddle-companion-${todayKey()}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  // Revoking in the same tick can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function importData(file) {
  if (!file) return;
  try {
    if (file.size > 10 * 1024 * 1024) throw new Error('Import file is too large');
    const parsed = JSON.parse(await file.text());
    const { settings, puzzles } = sanitizeImportedData(parsed);
    await updateStore((data) => {
      data.settings = { ...data.settings, ...settings };
      data.puzzles = { ...data.puzzles, ...puzzles };
    });
    const storedSettings = (await getStore()).settings;
    soft(chrome.runtime.sendMessage({
      type: 'RADDLE_SET_REMINDER',
      enabled: storedSettings.reminderEnabled,
      time: storedSettings.reminderTime
    }));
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
  const anagramButton = event.target.closest('button.anagram-toggle[data-anagram-id]');
  if (anagramButton instanceof HTMLButtonElement) {
    const anagramId = anagramButton.dataset.anagramId;
    if (!anagramId) return;
    void enqueue(async () => {
      if (expandedAnagrams.has(anagramId)) {
        expandedAnagrams.delete(anagramId);
        await renderToday();
        return;
      }
      expandedAnagrams.add(anagramId);
      await renderToday();
      if (!anagramIndex) {
        await loadAnagramIndex();
        await renderToday();
      }
    });
    return;
  }

  const button = event.target.closest('button[data-clue-key]');
  if (!(button instanceof HTMLButtonElement)) return;
  const puzzleKey = button.dataset.puzzleKey;
  const key = button.dataset.clueKey;
  if (!puzzleKey || !key) return;

  void enqueue(async () => {
    await updateStore((data) => {
      const record = data.puzzles[puzzleKey];
      if (!record) return;
      if (!isRecord(record.clues)) record.clues = {};
      if (!isRecord(record.clues[key])) record.clues[key] = {};
      const current = record.clues[key].status ?? 'none';
      const nextIndex = (CLUE_STATUS_ORDER.indexOf(current) + 1) % CLUE_STATUS_ORDER.length;
      record.clues[key].status = CLUE_STATUS_ORDER[nextIndex];
      record.updatedAt = Date.now();
    });
    await renderToday();
  });
});

$('#clue-summary').addEventListener('change', (event) => {
  const id = event.target?.id;
  if (id !== 'length-filter' && id !== 'explain-toggle' && id !== 'preview-toggle') return;
  const enabled = event.target.checked;
  const key =
    id === 'length-filter'
      ? 'lengthFilterEnabled'
      : id === 'explain-toggle'
        ? 'clueExplanationsEnabled'
        : 'cluePreviewEnabled';
  void enqueue(async () => {
    await updateStore((data) => {
      data.settings[key] = enabled;
    });
    await renderToday();
  });
});

$('#rung-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-rung-index]');
  if (!(button instanceof HTMLButtonElement)) return;
  void enqueue(async () => {
    selectedRungIndex = Number(button.dataset.rungIndex);
    rungSelectionPinned = true;
    await renderToday();
  });
});

$('#rung-current').addEventListener('input', (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  const puzzleKey = field.dataset.puzzleKey;
  if (field.dataset.rung === undefined || field.dataset.field === undefined || !puzzleKey) return;
  // Use the key the field was rendered for: currentState may already point at
  // the next puzzle while the old controls are still on screen.
  scheduleRungEdit(puzzleKey, Number(field.dataset.rung), field.dataset.field, field.value);
});

$('#archive-search').addEventListener('input', () => {
  if (archiveThemes) renderThemeList();
});

$('#reminder-enabled').addEventListener('change', () => {
  updateStreakHint();
  sendReminderSettings();
});
$('#reminder-time').addEventListener('change', sendReminderSettings);
$('#streak-alerts').addEventListener('change', (event) => {
  const enabled = event.target.checked;
  void enqueue(async () => {
    await updateStore((data) => {
      data.settings.streakAlertsEnabled = enabled;
      if (enabled && !data.settings.reminderEnabled) data.settings.reminderEnabled = true;
    });
    await loadSettings();
    sendReminderSettings();
  });
});
$('#track-hints').addEventListener('change', (event) => {
  const checked = event.target.checked;
  void enqueue(() => updateStore((data) => {
    data.settings.trackHints = checked;
  }));
});
$('#celebrations-enabled').addEventListener('change', (event) => {
  const checked = event.target.checked;
  void enqueue(() => updateStore((data) => {
    data.settings.celebrationsEnabled = checked;
  }));
});

$('#celebration-continue').addEventListener('click', dismissCelebration);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') dismissCelebration();
});

$('#export-data').addEventListener('click', () => soft(exportData()));
$('#import-data').addEventListener('click', () => $('#import-file').click());
$('#import-file').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (file) void enqueue(() => importData(file));
});
$('#clear-data').addEventListener('click', () => {
  if (!window.confirm('Delete all notes, stats, and settings stored by Raddle Companion?')) return;
  // Set synchronously so messages arriving during the async wipe are ignored.
  clearing = true;
  void (async () => {
    try {
      uiGeneration += 1;
      clearTimeout(noteSaveTimer);
      noteSaveTimer = null;
      pendingRungEdits.clear();
      dismissCelebration();
      await stateQueue.catch(() => {});
      await clearStore();
      currentState = null;
      lastRecord = null;
      archiveThemes = null;
      updatePrimaryTabLabel(null);
      soft(chrome.runtime.sendMessage({ type: 'RADDLE_SET_REMINDER', enabled: false }));
      await Promise.all([
        soft(loadSettings()),
        soft(renderToday()),
        soft(renderStats())
      ]);
    } finally {
      clearing = false;
    }
    // Reconnect so the panel reflects the still-open puzzle instead of an
    // empty view until the next tab event.
    soft(refreshState());
  })();
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== 'RADDLE_STATE') return;
  if (sender?.id !== chrome.runtime.id) return;
  // Only the tab the panel is tracking may drive its state; other raddle tabs
  // (archive links open in new tabs) broadcast too.
  if (trackedTabId == null || sender.tab?.id !== trackedTabId) return;
  if (message.payload == null) {
    clearTrackedState('Open a puzzle on raddle.quest');
    return;
  }
  if (!isValidPuzzleState(message.payload)) return;
  handleState(message.payload);
});

chrome.tabs.onActivated.addListener(() => soft(refreshState()));
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') soft(refreshState());
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes[STORAGE_KEY]) return;
  if ($('#view-stats').classList.contains('active')) void enqueue(renderStats);
});

setInterval(updateTimer, 1000);

applyColorScheme(systemColorScheme());
soft(loadSettings());
soft(refreshState());
