/*
 * Read-only DOM parser for raddle.quest.
 * Classic content script: exposes window.RaddleParser.parse(document, url).
 * Deliberately observes only what a player can see; it never reads answer data.
 */
(function () {
  'use strict';

  function normalizeText(value) {
    return String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseRungLength(placeholder) {
    const match = String(placeholder ?? '').match(/\((\d+)\)/);
    return match ? Number(match[1]) : null;
  }

  function dateKeyFromParts(year, month, day) {
    return [
      String(year).padStart(4, '0'),
      String(month).padStart(2, '0'),
      String(day).padStart(2, '0')
    ].join('-');
  }

  function parsePuzzleDate(url, headerText) {
    const urlMatch = String(url ?? '').match(/\/(\d{4})\/(\d{2})\/(\d{2})/);
    if (urlMatch) return dateKeyFromParts(urlMatch[1], urlMatch[2], urlMatch[3]);

    const text = normalizeText(headerText);
    const named = text.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (named) {
      const months = {
        january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
        july: 7, august: 8, september: 9, october: 10, november: 11, december: 12
      };
      const month = months[named[1].toLowerCase()];
      if (month) return dateKeyFromParts(named[3], month, named[2]);
    }

    // `new Date('YYYY-MM-DD')` is UTC midnight and rolls into the previous day
    // in negative-offset timezones; parse calendar dates as local parts.
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) return dateKeyFromParts(iso[1], iso[2], iso[3]);

    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) {
      return dateKeyFromParts(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
    }
    return null;
  }

  function findDateText(doc) {
    const candidates = [...doc.querySelectorAll('.font-mono')];
    for (const node of candidates) {
      const text = normalizeText(node.textContent);
      if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
      if (/\d{4}/.test(text) && /[A-Za-z]{3}/.test(text)) return text;
    }
    return '';
  }

  function findPuzzleNumber(doc) {
    const bodyText = normalizeText(doc.body?.innerText ?? doc.body?.textContent ?? '');
    const match = bodyText.match(/Raddle\s*#(\d+)/i);
    return match ? Number(match[1]) : null;
  }

  function findFromTo(doc) {
    const heading = doc.querySelector('main h2');
    const text = normalizeText(heading?.textContent ?? '');
    const match = text.match(/^From\s+(.+?)\s+to\s+(.+)$/i);
    if (!match) return { fromWord: null, toWord: null };
    return { fromWord: normalizeText(match[1]), toWord: normalizeText(match[2]) };
  }

  function findTheme(doc) {
    const link = doc.querySelector('main a[href^="/archive/"]');
    if (!link) return { name: null, slug: null };
    return {
      name: normalizeText(link.textContent) || null,
      slug: link.getAttribute('href')?.split('/').filter(Boolean).pop() ?? null
    };
  }

  function findDirection(doc) {
    const buttons = [...doc.querySelectorAll('button')];
    for (const button of buttons) {
      const text = normalizeText(button.textContent);
      if (/↑/.test(text) && /upwards/i.test(text)) return 'down';
      if (/↓/.test(text) && /downwards/i.test(text)) return 'up';
    }
    return 'down';
  }

  function letterCount(text) {
    return (String(text ?? '').match(/[A-Za-z]/g) ?? []).length || null;
  }

  function parseRungs(doc) {
    const nodes = [...doc.querySelectorAll('[id^="ladder-step-"]')];
    const lastIndex = nodes.length - 1;
    const rungs = nodes.map((node, index) => {
      const input = node.querySelector('input[type="text"]');
      const staticText = normalizeText(node.querySelector('div.py-3')?.textContent ?? '');
      const isAnchor = index === 0 || index === lastIndex;
      // The active rung keeps its length in a badge instead of the input placeholder.
      const lengthBadge = [...node.querySelectorAll('span')]
        .map((span) => span.textContent ?? '')
        .find((text) => /\((\d+)\)/.test(text));
      const length = isAnchor
        ? letterCount(staticText)
        : parseRungLength(input?.getAttribute('placeholder')) ??
          parseRungLength(lengthBadge) ??
          letterCount(staticText);
      const active =
        node.getAttribute('data-active') === 'true' ||
        node.classList.contains('raddle-rung-current-answer');

      return {
        index,
        length,
        displayText: staticText || null,
        typed: input?.value ?? '',
        active,
        isAnchor,
        editable: Boolean(input) && !input.disabled
      };
    });

    const activeIndex = rungs.findIndex((rung) => rung.active);
    return { rungs, activeIndex };
  }

  function parseClues(doc) {
    const spans = [...doc.querySelectorAll('.raddle-clue-question')];
    // The site keeps solved clues below a "Used clues" heading. They must not
    // be treated as pending clues, or they would be counted twice.
    const usedHeading = [...doc.querySelectorAll('h2, h3')].find((heading) =>
      /^(used|solved) clues?\b/i.test(normalizeText(heading.textContent))
    );
    const parents = new Set(
      spans
        .map((span) => span.parentElement)
        .filter((parent) => {
          if (!parent) return false;
          if (!usedHeading) return true;
          const isAfterUsed = usedHeading.compareDocumentPosition(parent) & Node.DOCUMENT_POSITION_FOLLOWING;
          return !isAfterUsed;
        })
    );
    const clues = [];

    for (const parent of parents) {
      const questionSpan = parent.querySelector('.raddle-clue-question');
      const currentWord = normalizeText(questionSpan?.textContent ?? '');
      const clone = parent.cloneNode(true);
      clone.querySelectorAll('.raddle-clue-question').forEach((span) => {
        span.textContent = '^';
      });
      const key = normalizeText(clone.textContent);
      if (!key) continue;
      // A revealed hint blanks the green word in every wrong clue with a
      // non-breaking space and fades its row. The one clue left unfaded is the
      // one the hint says is correct.
      clues.push({
        key,
        text: normalizeText(parent.textContent),
        currentWord,
        masked: Boolean(questionSpan) && !currentWord,
        faded: parent.classList.contains('opacity-50')
      });
    }
    return clues;
  }

  function detectCompletion(doc, rungs, activeIndex) {
    const area = doc.querySelector('#game-area') ?? doc.querySelector('main');
    const text = normalizeText(area?.textContent ?? '');
    if (/congratulations|you solved|you finished|you completed|all rungs/i.test(text)) return true;
    if (rungs.length < 2 || activeIndex !== -1) return false;
    return rungs.every((rung) => Boolean(rung.displayText));
  }

  function parse(doc, url) {
    if (!doc?.querySelector) return null;
    if (!doc.querySelector('#game-area') && !doc.querySelector('[id^="ladder-step-"]')) return null;

    const num = findPuzzleNumber(doc);
    const date = parsePuzzleDate(url, findDateText(doc));
    const { fromWord, toWord } = findFromTo(doc);
    const theme = findTheme(doc);
    const { rungs, activeIndex } = parseRungs(doc);
    const clues = parseClues(doc);
    const completed = detectCompletion(doc, rungs, activeIndex);

    return {
      key: num != null ? String(num) : date ?? 'current',
      num,
      date,
      fromWord,
      toWord,
      theme: theme.name,
      themeSlug: theme.slug,
      direction: findDirection(doc),
      activeIndex,
      rungs,
      clues,
      completed,
      url
    };
  }

  window.RaddleParser = { parse };
})();
