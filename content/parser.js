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

  function parseRungWordLengths(placeholder) {
    const match = String(placeholder ?? '').match(/\((\d+(?:\s+\d+)*)\)/);
    if (!match) return null;
    const lengths = match[1]
      .trim()
      .split(/\s+/)
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);
    return lengths.length ? lengths : null;
  }

  function parseRungLength(placeholder) {
    const lengths = parseRungWordLengths(placeholder);
    return lengths ? lengths.reduce((sum, n) => sum + n, 0) : null;
  }

  function dateKeyFromParts(year, month, day) {
    return [
      String(year).padStart(4, '0'),
      String(month).padStart(2, '0'),
      String(day).padStart(2, '0')
    ].join('-');
  }

  function isValidDateKey(dateKey) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey ?? ''));
    if (!match) return false;
    const [year, month, day] = match.slice(1).map(Number);
    if (month < 1 || month > 12 || day < 1) return false;
    const date = new Date(year, month - 1, day);
    return (
      date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    );
  }

  function parsePuzzleDate(url, headerText) {
    const urlMatch = String(url ?? '').match(/\/(\d{4})\/(\d{2})\/(\d{2})/);
    if (urlMatch) {
      const fromUrl = dateKeyFromParts(urlMatch[1], urlMatch[2], urlMatch[3]);
      if (isValidDateKey(fromUrl)) return fromUrl;
    }

    const text = normalizeText(headerText);
    const named = text.match(/([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (named) {
      const months = {
        january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
        july: 7, august: 8, september: 9, october: 10, november: 11, december: 12
      };
      const month = months[named[1].toLowerCase()];
      if (month) {
        const fromHeader = dateKeyFromParts(named[3], month, named[2]);
        if (isValidDateKey(fromHeader)) return fromHeader;
      }
    }

    // `new Date('YYYY-MM-DD')` is UTC midnight and rolls into the previous day
    // in negative-offset timezones; parse calendar dates as local parts.
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) {
      const fromIso = dateKeyFromParts(iso[1], iso[2], iso[3]);
      if (isValidDateKey(fromIso)) return fromIso;
    }

    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) {
      const key = dateKeyFromParts(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
      return isValidDateKey(key) ? key : null;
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
    return (String(text ?? '').match(/\p{L}/gu) ?? []).length || null;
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
        .find((text) => /\((\d+(?:\s+\d+)*)\)/.test(text));
      const wordLengths = isAnchor
        ? null
        : parseRungWordLengths(input?.getAttribute('placeholder')) ??
          parseRungWordLengths(lengthBadge);
      const length = isAnchor
        ? letterCount(staticText)
        : (wordLengths ? wordLengths.reduce((sum, n) => sum + n, 0) : null) ??
          letterCount(staticText);
      const active =
        node.getAttribute('data-active') === 'true' ||
        node.classList.contains('raddle-rung-current-answer');

      return {
        index,
        length,
        wordLengths: wordLengths ?? (length ? [length] : null),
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
    if (rungs.length >= 2 && activeIndex === -1 && rungs.every((rung) => Boolean(rung.displayText))) {
      return true;
    }
    // Only trust a banner phrase once no rung is active: #game-area also holds
    // clue text, About prose and hidden dialogs, so a bare keyword match could
    // permanently mark a running puzzle complete.
    if (activeIndex !== -1) return false;
    const area = doc.querySelector('#game-area') ?? doc.querySelector('main');
    const text = normalizeText(area?.textContent ?? '');
    return /\bcongratulations\b[^.]{0,40}\b(solved|finished|completed)\b|\byou solved (it|the puzzle)\b|\bpuzzle (?:is )?complete\b/i.test(
      text
    );
  }

  function pageKey(url) {
    try {
      const path = new URL(String(url ?? '')).pathname.replace(/\/+$/, '');
      return `page:${path || '/'}`;
    } catch (_) {
      return 'page:unknown';
    }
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
      key: num != null ? String(num) : date ?? pageKey(url),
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
