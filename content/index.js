/*
 * Content script: observes the visible Raddle puzzle and reports read-only state.
 * It never changes the site's DOM.
 */
(function () {
  'use strict';

  // Programmatic re-injection must not stack observers/listeners, but an
  // orphaned copy from before an extension reload must be replaceable: its
  // chrome.runtime is invalidated and it can no longer talk to the extension.
  function extensionAlive() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch (_) {
      return false;
    }
  }

  const previous =
    window.__raddleCompanion?.marker === 'raddle-companion' ? window.__raddleCompanion : null;
  if (previous && extensionAlive()) return;
  if (previous) {
    try {
      previous.observer?.disconnect?.();
    } catch (_) {
      // Old observer is already gone.
    }
    try {
      previous.abort?.abort?.();
    } catch (_) {
      // Old listeners are already gone.
    }
  }

  const abort = new AbortController();
  const lifecycle = { marker: 'raddle-companion', observer: null, abort };
  try {
    Object.defineProperty(window, '__raddleCompanion', {
      value: lifecycle,
      configurable: true,
      writable: true
    });
  } catch (_) {
    window.__raddleCompanion = lifecycle;
  }

  let lastState = null;
  let nullPublished = false;
  let timer = null;
  let dirtySince = null;

  function parseCurrent() {
    try {
      if (typeof window.RaddleParser?.parse !== 'function') return null;
      const state = window.RaddleParser.parse(document, location.href);
      if (!state) return null;
      // Raddle stamps <html class="dark"> when its UI toggle selects dark mode.
      state.colorScheme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
      return state;
    } catch (error) {
      console.warn('[Raddle Companion] parse failed', error);
      return null;
    }
  }

  function broadcast(payload) {
    try {
      const result = chrome.runtime.sendMessage({ type: 'RADDLE_STATE', payload });
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch (_) {
      // No side panel listening; ignore.
    }
  }

  function publishNow() {
    timer = null;
    dirtySince = null;
    const state = parseCurrent();
    if (!state) {
      // Clear the panel instead of leaving the previous puzzle on screen after
      // a SPA navigation to /archive, /about, or a transient parse failure.
      lastState = null;
      if (!nullPublished) {
        nullPublished = true;
        broadcast(null);
      }
      return;
    }
    nullPublished = false;
    // The observer sees every site animation/keystroke; skip no-op broadcasts.
    if (lastState && JSON.stringify(state) === JSON.stringify(lastState)) return;
    lastState = state;
    broadcast(state);
  }

  // Debounce bursts, but do not starve under continuous mutations: publish at
  // least once a second while the page keeps changing.
  function publishSoon() {
    const now = Date.now();
    if (dirtySince == null) dirtySince = now;
    clearTimeout(timer);
    const wait = Math.max(0, Math.min(300, dirtySince + 1000 - now));
    timer = setTimeout(publishNow, wait);
  }

  const observer = new MutationObserver(publishSoon);
  lifecycle.observer = observer;
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'data-active', 'disabled', 'placeholder', 'value']
  });

  document.addEventListener('input', publishSoon, { capture: true, signal: abort.signal });
  document.addEventListener('change', publishSoon, { capture: true, signal: abort.signal });

  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!target.closest('button[aria-label="Show hint"]')) return;
      // Parse now: lastState may still describe the previous SPA route.
      const state = parseCurrent();
      if (!state?.key) return;

      try {
        const result = chrome.runtime.sendMessage({
          type: 'RADDLE_HINT_CLICK',
          key: state.key
        });
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch (_) {
        // Ignore.
      }
      publishSoon();
    },
    { capture: true, signal: abort.signal }
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'RADDLE_GET_STATE') return false;
    // Re-parse: the cached state may belong to the previous SPA route.
    sendResponse({ type: 'RADDLE_STATE', payload: parseCurrent() });
    return false;
  });

  publishNow();
})();
