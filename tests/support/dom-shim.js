// A deliberately small DOM stand-in for the content/parser.js tests.
// It implements only selectors and operations the parser actually uses:
// tag/id/class selectors, attribute presence/prefix/exact selectors,
// descendant combinators, comma groups, textContent, classList, cloneNode,
// and document-order comparison. It is not a general DOM implementation.

export const DOCUMENT_POSITION_PRECEDING = 2;
export const DOCUMENT_POSITION_FOLLOWING = 4;

export const Node = { DOCUMENT_POSITION_PRECEDING, DOCUMENT_POSITION_FOLLOWING };

class TextNode {
  constructor(value, ownerDocument) {
    this.nodeType = 3;
    this.nodeValue = String(value);
    this.parentElement = null;
    this.ownerDocument = ownerDocument ?? null;
    this.order = -1;
  }

  get textContent() {
    return this.nodeValue;
  }

  set textContent(value) {
    this.nodeValue = String(value);
  }
}

class ClassList {
  constructor(element) {
    this.element = element;
  }

  contains(name) {
    return this.element.className.split(/\s+/).includes(name);
  }

  add(name) {
    if (!this.contains(name)) {
      this.element.setAttribute('class', [this.element.className, name].filter(Boolean).join(' '));
    }
  }

  remove(name) {
    this.element.setAttribute(
      'class',
      this.element.className.split(/\s+/).filter((item) => item && item !== name).join(' ')
    );
  }
}

function matchesSimple(element, simple) {
  let rest = simple;
  const tag = rest.match(/^[A-Za-z][\w-]*/);
  if (tag) {
    if (element.tagName !== tag[0].toUpperCase()) return false;
    rest = rest.slice(tag[0].length);
  }

  while (rest) {
    if (rest.startsWith('#')) {
      const match = rest.match(/^#([A-Za-z_][\w-]*)/);
      if (!match || element.id !== match[1]) return false;
      rest = rest.slice(match[0].length);
    } else if (rest.startsWith('.')) {
      const match = rest.match(/^\.([A-Za-z_][\w-]*)/);
      if (!match || !element.classList.contains(match[1])) return false;
      rest = rest.slice(match[0].length);
    } else if (rest.startsWith('[')) {
      const match = rest.match(/^\[([^\]]+)\]/);
      if (!match) return false;
      rest = rest.slice(match[0].length);
      const attribute = match[1];
      const comparison = attribute.match(/^([\w-]+)(\^?)=\s*"([^"]*)"/);
      if (comparison) {
        const actual = element.getAttribute(comparison[1]);
        if (actual == null) return false;
        if (comparison[2] === '^') {
          if (!actual.startsWith(comparison[3])) return false;
        } else if (actual !== comparison[3]) {
          return false;
        }
      } else if (!element.hasAttribute(attribute)) {
        return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

function splitSelector(group) {
  const parts = [];
  let current = '';
  let depth = 0;
  let quote = null;
  for (const char of group) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '[') depth += 1;
    if (char === ']') depth = Math.max(0, depth - 1);
    if (/\s/.test(char) && depth === 0) {
      if (current) parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current) parts.push(current);
  return parts;
}

function matchesGroup(element, group) {
  const parts = splitSelector(group);
  if (!parts.length || !matchesSimple(element, parts[parts.length - 1])) return false;
  let ancestor = element.parentElement;
  for (let index = parts.length - 2; index >= 0; index -= 1) {
    while (ancestor && !matchesSimple(ancestor, parts[index])) ancestor = ancestor.parentElement;
    if (!ancestor) return false;
    ancestor = ancestor.parentElement;
  }
  return true;
}

// Minimal event plumbing for content-script tests.
class ListenerTarget {
  constructor() {
    this._listeners = [];
  }

  addEventListener(type, fn, options = {}) {
    const settings = typeof options === 'object' && options !== null ? options : {};
    if (settings.signal?.aborted) return;
    const entry = { type, fn, options: settings };
    this._listeners.push(entry);
    if (settings.signal) {
      settings.signal.addEventListener('abort', () => this.removeEventListener(type, fn));
    }
  }

  removeEventListener(type, fn) {
    this._listeners = this._listeners.filter((entry) => !(entry.type === type && entry.fn === fn));
  }

  dispatchEvent(event) {
    for (const entry of [...this._listeners]) {
      if (entry.type !== event?.type) continue;
      if (entry.options?.signal?.aborted) continue;
      entry.fn(event);
    }
    return true;
  }
}

export class Element extends ListenerTarget {
  constructor(tagName, attributes = {}, ownerDocument = null) {
    super();
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this.attributes = { ...attributes };
    this.children = [];
    this.parentElement = null;
    this.ownerDocument = ownerDocument;
    this.order = -1;
    this.disabled = false;
    this.value = '';
    this._classList = new ClassList(this);
  }

  get id() {
    return this.attributes.id ?? '';
  }

  get className() {
    return this.attributes.class ?? '';
  }

  set className(value) {
    this.setAttribute('class', value);
  }

  get classList() {
    return this._classList;
  }

  get dataset() {
    const result = {};
    for (const [name, value] of Object.entries(this.attributes)) {
      if (!name.startsWith('data-')) continue;
      const key = name.slice(5).replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
      result[key] = value;
    }
    return result;
  }

  closest(selector) {
    const groups = selector.split(',').map((part) => part.trim()).filter(Boolean);
    let node = this;
    while (node && node.nodeType === 1) {
      if (groups.some((group) => matchesGroup(node, group))) return node;
      node = node.parentElement;
    }
    return null;
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name);
  }

  appendChild(child) {
    if (child.parentElement) child.parentElement.removeChild(child);
    child.parentElement = this;
    child.ownerDocument = this.ownerDocument ?? child.ownerDocument;
    this.children.push(child);
    this.ownerDocument?.renumber();
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index !== -1) this.children.splice(index, 1);
    child.parentElement = null;
    this.ownerDocument?.renumber();
    return child;
  }

  get textContent() {
    return this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    this.children = [];
    const text = new TextNode(value, this.ownerDocument);
    text.parentElement = this;
    this.children.push(text);
    this.ownerDocument?.renumber();
  }

  // Enough of innerText for a detached fixture; the real DOM collapses
  // whitespace, but the fixture below uses single spaces already.
  get innerText() {
    return this.textContent;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    const groups = selector.split(',').map((part) => part.trim()).filter(Boolean);
    const result = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.nodeType !== 1) continue;
        if (groups.some((group) => matchesGroup(child, group))) result.push(child);
        walk(child);
      }
    };
    walk(this);
    return result.sort((a, b) => a.order - b.order);
  }

  cloneNode(deep = false) {
    const clone = new Element(this.tagName, this.attributes, this.ownerDocument);
    clone.disabled = this.disabled;
    clone.value = this.value;
    if (deep) {
      for (const child of this.children) {
        const copy = child.nodeType === 1
          ? child.cloneNode(true)
          : new TextNode(child.nodeValue, this.ownerDocument);
        copy.parentElement = clone;
        clone.children.push(copy);
      }
    }
    return clone;
  }

  compareDocumentPosition(other) {
    if (other === this) return 0;
    return other.order > this.order ? DOCUMENT_POSITION_FOLLOWING : DOCUMENT_POSITION_PRECEDING;
  }
}

export class Document extends ListenerTarget {
  constructor() {
    super();
    this.documentElement = new Element('html', {}, this);
    this.body = new Element('body', {}, this);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  createElement(tagName, attributes = {}) {
    return new Element(tagName, attributes, this);
  }

  createTextNode(value) {
    return new TextNode(value, this);
  }

  renumber() {
    let counter = 0;
    const walk = (node) => {
      node.order = counter;
      counter += 1;
      for (const child of node.children ?? []) walk(child);
    };
    walk(this.documentElement);
  }

  querySelector(selector) {
    return this.documentElement.querySelector(selector);
  }

  querySelectorAll(selector) {
    return this.documentElement.querySelectorAll(selector);
  }
}
