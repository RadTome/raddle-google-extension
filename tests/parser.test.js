import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { parsePuzzleDate } from '../shared/helpers.js';
import { Document, Node } from './support/dom-shim.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const parserSource = fs.readFileSync(path.resolve(here, '../content/parser.js'), 'utf8');

// content/parser.js is a classic content script (an IIFE that assigns
// window.RaddleParser), so load it in a vm with a minimal window and Node shim.
function loadParser() {
  const sandbox = { window: {}, Node, URL };
  vm.createContext(sandbox);
  vm.runInContext(parserSource, sandbox, { filename: 'content/parser.js' });
  return sandbox.window.RaddleParser;
}

const parser = loadParser();

// Values returned from a vm context have a different realm prototype, so
// normalize them before using deep-strict comparisons.
const plain = (value) => JSON.parse(JSON.stringify(value));

function element(doc, tag, attributes, ...children) {
  const node = doc.createElement(tag, attributes);
  for (const child of children) {
    if (child == null) continue;
    node.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
  }
  return node;
}

function buildFixture() {
  const doc = new Document();
  const date = element(doc, 'span', { class: 'font-mono' }, 'Sun, November 22, 2026');
  const heading = element(doc, 'h2', {}, 'From COLD to WARM');
  const theme = element(doc, 'a', { href: '/archive/animals' }, 'Animal themes');
  const direction = element(doc, 'button', {}, 'Solve downwards ↓');

  const rung0 = element(doc, 'div', { id: 'ladder-step-0' },
    element(doc, 'div', { class: 'py-3' }, 'COLD'));
  const rung1 = element(doc, 'div', { id: 'ladder-step-1' },
    element(doc, 'div', { class: 'py-3' }, 'FLAME'));
  const activeInput = element(doc, 'input', { type: 'text', placeholder: '◻️◻️◻️◻️◻️ (5)' });
  activeInput.value = 'G';
  const rung2 = element(doc, 'div', { id: 'ladder-step-2', 'data-active': 'true' },
    activeInput, element(doc, 'span', {}, '(5)'));
  const rung3 = element(doc, 'div', { id: 'ladder-step-3' },
    element(doc, 'div', { class: 'py-3' }, 'WARM'));

  const clue1 = element(doc, 'div', { class: 'clue' },
    'Change one letter in ',
    element(doc, 'span', { class: 'raddle-clue-question' }, 'COLD'),
    ' to get a sudden burst');
  const clue2 = element(doc, 'div', { class: 'clue' },
    'Add a letter to the front of ',
    element(doc, 'span', { class: 'raddle-clue-question' }, 'FLAME'),
    ' to make something sweet');
  const usedHeading = element(doc, 'h3', {}, 'Used clues');
  const usedClue = element(doc, 'div', { class: 'clue' },
    'Double a letter in ',
    element(doc, 'span', { class: 'raddle-clue-question' }, 'WARM'),
    ' to get a heat word');

  const gameArea = element(doc, 'div', { id: 'game-area' },
    heading, theme, direction, rung0, rung1, rung2, rung3,
    clue1, clue2, usedHeading, usedClue);
  const main = element(doc, 'main', {}, date, gameArea);
  doc.body.appendChild(element(doc, 'p', {}, 'Raddle #123'));
  doc.body.appendChild(main);

  return { doc, gameArea, direction, activeInput, rung2, usedHeading, usedClue };
}

test('RaddleParser is exposed by the classic script', () => {
  assert.ok(parser);
  assert.equal(typeof parser.parse, 'function');
});

test('parse returns null when the page has no game area or ladder', () => {
  const doc = new Document();
  doc.body.appendChild(element(doc, 'p', {}, 'Nothing to see here'));
  assert.equal(parser.parse(doc, 'https://raddle.quest/'), null);
  assert.equal(parser.parse(null, 'https://raddle.quest/'), null);
});

test('parse reads ladder rungs, active rung, theme, from/to, direction, number and header date', () => {
  const { doc } = buildFixture();
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));

  assert.equal(state.key, '123');
  assert.equal(state.num, 123);
  assert.equal(state.date, '2026-11-22');
  assert.equal(state.fromWord, 'COLD');
  assert.equal(state.toWord, 'WARM');
  assert.equal(state.theme, 'Animal themes');
  assert.equal(state.themeSlug, 'animals');
  assert.equal(state.direction, 'up');
  assert.equal(state.activeIndex, 2);
  assert.equal(state.completed, false);

  assert.deepEqual(state.rungs.map((rung) => [rung.index, rung.length, rung.active, rung.isAnchor, rung.editable]), [
    [0, 4, false, true, false],
    [1, 5, false, false, false],
    [2, 5, true, false, true],
    [3, 4, false, true, false]
  ]);
  assert.equal(state.rungs[1].displayText, 'FLAME');
  assert.equal(state.rungs[2].typed, 'G');
  assert.equal(state.rungs[2].displayText, null);
});

test('parse ignores the "Used clues" section and builds stable caret keys', () => {
  const { doc } = buildFixture();
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));

  assert.deepEqual(state.clues, [
    {
      key: 'Change one letter in ^ to get a sudden burst',
      text: 'Change one letter in COLD to get a sudden burst',
      currentWord: 'COLD',
      masked: false,
      faded: false
    },
    {
      key: 'Add a letter to the front of ^ to make something sweet',
      text: 'Add a letter to the front of FLAME to make something sweet',
      currentWord: 'FLAME',
      masked: false,
      faded: false
    }
  ]);
  assert.equal(state.clues.some((clue) => /Double a letter/.test(clue.text)), false);
});

test('parse records faded and masked clues after a hint is revealed', () => {
  const { doc } = buildFixture();
  const rows = [...doc.querySelectorAll('.clue')];
  rows[0].classList.add('opacity-50');
  rows[0].querySelector('.raddle-clue-question').textContent = '\u00a0';
  rows[1].querySelector('.raddle-clue-question').textContent = '\u00a0';

  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.deepEqual(
    state.clues.map((clue) => [clue.key, clue.currentWord, clue.masked, clue.faded]),
    [
      ['Change one letter in ^ to get a sudden burst', '', true, true],
      ['Add a letter to the front of ^ to make something sweet', '', true, false]
    ]
  );
});

test('parse prefers a date permalink in the URL over the header text', () => {
  const { doc } = buildFixture();
  const state = plain(parser.parse(doc, 'https://raddle.quest/2026/11/20'));
  assert.equal(state.date, '2026-11-20');
});

test('parse accepts an ISO date header without letters', () => {
  const { doc } = buildFixture();
  doc.querySelector('.font-mono').textContent = '2026-11-22';
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.date, '2026-11-22');
});

test('parse does not trust a congratulations phrase while a rung is still active', () => {
  const { doc, gameArea } = buildFixture();
  gameArea.appendChild(doc.createTextNode('Congratulations, you solved it!'));
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.completed, false);
});

test('parse detects completion from a banner once no rung is active', () => {
  const { doc, gameArea, activeInput, rung2 } = buildFixture();
  rung2.removeChild(activeInput);
  rung2.removeAttribute('data-active');
  gameArea.appendChild(doc.createTextNode('Congratulations, you solved it!'));
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.activeIndex, -1);
  assert.equal(state.completed, true);
});

test('parse detects completion when every rung has a visible answer and none is active', () => {
  const { doc, activeInput, rung2 } = buildFixture();
  rung2.removeChild(activeInput);
  rung2.removeAttribute('data-active');
  rung2.appendChild(element(doc, 'div', { class: 'py-3' }, 'BRIGHT'));

  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.activeIndex, -1);
  assert.equal(state.completed, true);
  assert.equal(state.rungs.every((rung) => Boolean(rung.displayText)), true);
});

test('parse reads the direction toggle for upward puzzles', () => {
  const { doc, direction } = buildFixture();
  direction.textContent = 'Solve upwards ↑';
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.direction, 'down');
});

test('parse treats a rung with the current-answer class as active', () => {
  const { doc, rung2 } = buildFixture();
  rung2.removeAttribute('data-active');
  rung2.classList.add('raddle-rung-current-answer');
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.activeIndex, 2);
});

test('parse falls back to the length badge when the input placeholder is empty', () => {
  const { doc, activeInput } = buildFixture();
  activeInput.setAttribute('placeholder', '');
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.rungs[2].length, 5);
});

test('parse marks a disabled active input as not editable', () => {
  const { doc, activeInput } = buildFixture();
  activeInput.disabled = true;
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.rungs[2].editable, false);
});

test('parse tolerates a missing theme, heading and direction button', () => {
  const { doc, gameArea, direction } = buildFixture();
  const heading = doc.querySelector('main h2');
  const theme = doc.querySelector('main a[href^="/archive/"]');
  heading.parentElement.removeChild(heading);
  theme.parentElement.removeChild(theme);
  direction.parentElement.removeChild(direction);

  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.theme, null);
  assert.equal(state.themeSlug, null);
  assert.equal(state.fromWord, null);
  assert.equal(state.toWord, null);
  assert.equal(state.direction, 'down');
  assert.equal(gameArea.parentElement, doc.querySelector('main'));
});

test('parse still reads the ladder when #game-area is missing', () => {
  const { doc, gameArea } = buildFixture();
  gameArea.parentElement.removeChild(gameArea);
  doc.querySelector('main').appendChild(
    element(doc, 'div', { id: 'ladder-step-0' }, element(doc, 'div', { class: 'py-3' }, 'COLD'))
  );
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.rungs.length, 1);
  assert.equal(state.rungs[0].displayText, 'COLD');
});

test('parse keys a puzzle by page URL when neither number nor date is available', () => {
  const { doc } = buildFixture();
  doc.body.children[0].textContent = 'No puzzle number here';
  doc.querySelector('.font-mono').textContent = '';
  const state = plain(parser.parse(doc, 'https://raddle.quest/archive/animals'));
  assert.equal(state.key, 'page:/archive/animals');
});

test('parse excludes the "Solved clues" heading variant', () => {
  const { doc, usedHeading } = buildFixture();
  usedHeading.textContent = 'Solved clues';
  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.clues.some((clue) => /Double a letter/.test(clue.text)), false);
});

test('parse replaces every question span with a caret in the clue key', () => {
  const doc = new Document();
  const parent = element(
    doc,
    'div',
    { class: 'clue' },
    'Mix ',
    element(doc, 'span', { class: 'raddle-clue-question' }, 'CAT'),
    ' with ',
    element(doc, 'span', { class: 'raddle-clue-question' }, 'DOG')
  );
  doc.body.appendChild(element(doc, 'div', { id: 'game-area' }, parent));

  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.clues.length, 1);
  assert.equal(state.clues[0].key, 'Mix ^ with ^');
});

test('parse does not infer completion from a single-rung ladder', () => {
  const doc = new Document();
  const rung = element(doc, 'div', { id: 'ladder-step-0' }, element(doc, 'div', { class: 'py-3' }, 'COLD'));
  doc.body.appendChild(element(doc, 'div', { id: 'game-area' }, rung));

  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.activeIndex, -1);
  assert.equal(state.completed, false);
});

test('parser date normalization stays in sync with shared/helpers.js', () => {
  const cases = [
    ['https://raddle.quest/2026/11/22', 'Sun, November 23, 2026'],
    ['https://raddle.quest/', 'Sun, November 22, 2026'],
    ['https://raddle.quest/', '2026-11-22'],
    ['https://raddle.quest/2026/13/45', 'Sun, November 22, 2026'],
    ['https://raddle.quest/', 'Nothing here'],
    ['https://raddle.quest/', '']
  ];
  for (const [url, header] of cases) {
    const { doc } = buildFixture();
    doc.querySelector('.font-mono').textContent = header;
    const state = plain(parser.parse(doc, url));
    assert.equal(state.date, parsePuzzleDate(url, header), `${url} | ${header}`);
  }
});

test('parse reads multi-word rung lengths such as (3 3)', () => {
  const doc = new Document();
  const step0 = element(doc, 'div', { id: 'ladder-step-0' }, element(doc, 'div', { class: 'py-3' }, 'SEA'));
  const step1 = element(
    doc,
    'div',
    { id: 'ladder-step-1', 'data-active': 'true' },
    element(doc, 'span', {}, '(3 3)'),
    element(doc, 'input', { type: 'text', placeholder: '' })
  );
  const step2 = element(
    doc,
    'div',
    { id: 'ladder-step-2' },
    element(doc, 'input', { type: 'text', placeholder: '◼️◼️◼️ ◼️◼️◼️ (4 2)' })
  );
  const step3 = element(doc, 'div', { id: 'ladder-step-3' }, element(doc, 'div', { class: 'py-3' }, 'SALT'));
  doc.body.appendChild(element(doc, 'div', { id: 'game-area' }, step0, step1, step2, step3));

  const state = plain(parser.parse(doc, 'https://raddle.quest/'));
  assert.equal(state.rungs[1].length, 6);
  assert.deepEqual(state.rungs[1].wordLengths, [3, 3]);
  assert.equal(state.rungs[2].length, 6);
  assert.deepEqual(state.rungs[2].wordLengths, [4, 2]);
});
