/*
 * Content script: observes the visible Raddle puzzle and reports read-only state.
 * It never changes the site's DOM.
 */
(function () {
  'use strict';

  // Programmatic re-injection must not stack multiple observers/listeners.
  if (window.__raddleCompanionInjected) return;
  window.__raddleCompanionInjected = true;

  let lastState = null;
  let timer = null;

  function parseCurrent() {
    try {
      const state = window.RaddleParser?.parse(document, location.href) ?? null;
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
    const state = parseCurrent();
    if (!state) return;
    // The observer sees every site animation/keystroke; skip no-op broadcasts.
    if (lastState && JSON.stringify(state) === JSON.stringify(lastState)) return;
    lastState = state;
    broadcast(state);
  }

  function publishSoon() {
    clearTimeout(timer);
    timer = setTimeout(publishNow, 300);
  }

  const observer = new MutationObserver(publishSoon);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'data-active', 'disabled', 'placeholder', 'value']
  });

  document.addEventListener('input', publishSoon, true);
  document.addEventListener('change', publishSoon, true);

  document.addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!target.closest('button[aria-label="Show hint"]')) return;
      if (!lastState?.key) return;

      try {
        const result = chrome.runtime.sendMessage({
          type: 'RADDLE_HINT_CLICK',
          key: lastState.key
        });
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch (_) {
        // Ignore.
      }
      publishSoon();
    },
    true
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'RADDLE_GET_STATE') return false;
    const state = lastState ?? parseCurrent();
    sendResponse({ type: 'RADDLE_STATE', payload: state });
    return false;
  });

  publishNow();
})();
