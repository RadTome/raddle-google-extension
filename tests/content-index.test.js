import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Document, Element, Node } from './support/dom-shim.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const parserSource = fs.readFileSync(path.resolve(here, '../content/parser.js'), 'utf8');
const indexSource = fs.readFileSync(path.resolve(here, '../content/index.js'), 'utf8');

function buildDocument() {
  const doc = new Document();
  const rung = doc.createElement('div', { id: 'ladder-step-0' });
  const answer = doc.createElement('div', { class: 'py-3' });
  answer.textContent = 'COLD';
  rung.appendChild(answer);
  const gameArea = doc.createElement('div', { id: 'game-area' });
  gameArea.appendChild(rung);
  const main = doc.createElement('main');
  main.appendChild(gameArea);
  doc.body.appendChild(main);
  const label = doc.createElement('p');
  label.textContent = 'Raddle #5';
  doc.body.appendChild(label);
  return { doc, main };
}

// content/index.js is a classic IIFE, so run it in a vm with the parser, a
// minimal event-capable DOM and a mocked chrome runtime.
function setup() {
  const { doc, main } = buildDocument();
  const sent = [];
  const observers = [];
  const runtimeListeners = [];

  class MockMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      observers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      if (!this.disconnected) this.callback([]);
    }
  }

  const chrome = {
    runtime: {
      id: 'test-extension',
      sendMessage: (message) => {
        sent.push(message);
        return Promise.resolve({});
      },
      onMessage: { addListener: (fn) => runtimeListeners.push(fn) }
    }
  };

  const sandbox = {
    console,
    JSON,
    Date,
    URL,
    AbortController,
    Element,
    Node,
    MutationObserver: MockMutationObserver,
    chrome,
    document: doc,
    location: { href: 'https://raddle.quest/', pathname: '/' },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id)
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(parserSource, sandbox, { filename: 'content/parser.js' });
  vm.runInContext(indexSource, sandbox, { filename: 'content/index.js' });

  return {
    sandbox,
    doc,
    main,
    sent,
    observers,
    runtimeListeners,
    reinject() {
      vm.runInContext(indexSource, sandbox, { filename: 'content/index.js' });
    },
    trigger() {
      observers.at(-1).trigger();
    }
  };
}

test('publishes the parsed state immediately and dedupes identical broadcasts', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = setup();

  assert.equal(env.sent.length, 1);
  assert.equal(env.sent[0].type, 'RADDLE_STATE');
  assert.equal(env.sent[0].payload.key, '5');

  env.trigger();
  t.mock.timers.tick(300);
  assert.equal(env.sent.length, 1, 'identical state is not re-broadcast');
});

test('re-injection is ignored while alive but replaces an orphaned instance', () => {
  const env = setup();
  env.reinject();
  assert.equal(env.observers.length, 1);

  env.sandbox.chrome.runtime.id = undefined;
  env.reinject();
  assert.equal(env.observers.length, 2);
  assert.equal(env.observers[0].disconnected, true);
  env.sandbox.chrome.runtime.id = 'test-extension';
});

test('broadcasts a null payload when the page stops being a puzzle', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = setup();

  env.doc.body.removeChild(env.main);
  env.trigger();
  t.mock.timers.tick(300);
  assert.equal(env.sent.length, 2);
  assert.equal(env.sent[1].type, 'RADDLE_STATE');
  assert.equal(env.sent[1].payload, null);

  env.trigger();
  t.mock.timers.tick(300);
  assert.equal(env.sent.length, 2, 'a repeated null is not re-broadcast');
});

test('continuous mutations still publish within a second', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const env = setup();

  for (let index = 0; index < 5; index += 1) {
    env.doc.body.children[1].textContent = `Raddle #${6 + index}`;
    env.trigger();
    t.mock.timers.tick(200);
  }
  assert.equal(env.sent.length, 2, 'the one-second cap forces a publish');
});

test('a hint click reports the freshly parsed key', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = setup();

  const hint = env.doc.createElement('button', { 'aria-label': 'Show hint' });
  env.main.appendChild(hint);
  env.doc.dispatchEvent({ type: 'click', target: hint });
  const hintMessage = env.sent.find((message) => message.type === 'RADDLE_HINT_CLICK');
  assert.equal(hintMessage?.type, 'RADDLE_HINT_CLICK');
  assert.equal(hintMessage?.key, '5');

  const other = env.doc.createElement('button', {});
  env.doc.dispatchEvent({ type: 'click', target: other });
  assert.equal(env.sent.filter((message) => message.type === 'RADDLE_HINT_CLICK').length, 1);
});

test('RADDLE_GET_STATE re-parses instead of trusting the cached state', () => {
  const env = setup();
  let response = null;
  const respond = () => env.runtimeListeners[0]({ type: 'RADDLE_GET_STATE' }, {}, (value) => {
    response = value;
  });

  respond();
  assert.equal(response.payload.key, '5');

  env.doc.body.removeChild(env.main);
  respond();
  assert.equal(response.payload, null);
});
