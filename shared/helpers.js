// Pure helpers shared by the content script, side panel, background worker, and tests.
// No Chrome APIs and no DOM access in this module.

export const STORAGE_KEY = 'raddleCompanion.v1';
export const REMINDER_ALARM = 'raddle-daily-reminder';
export const RADDLE_ORIGIN = 'https://raddle.quest';

// Keys that could reach an object's prototype through bracket assignment.
export const UNSAFE_KEYS = Object.freeze(new Set(['__proto__', 'constructor', 'prototype']));

export const DEFAULT_SETTINGS = Object.freeze({
  reminderEnabled: false,
  reminderTime: '20:00',
  trackHints: true,
  streakAlertsEnabled: false,
  lengthFilterEnabled: true,
  clueExplanationsEnabled: true,
  cluePreviewEnabled: true,
  rungNotesOpen: false,
  celebrationsEnabled: true
});

export function defaultData() {
  return {
    settings: { ...DEFAULT_SETTINGS },
    puzzles: {},
    archiveCache: null
  };
}

/** Normalize whitespace in text captured from the page. */
export function normalizeText(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse per-word answer lengths from placeholders such as "(4)" or "(3 3)". */
export function parseRungWordLengths(placeholder) {
  const match = String(placeholder ?? '').match(/\((\d+(?:\s+\d+)*)\)/);
  if (!match) return null;
  const lengths = match[1]
    .trim()
    .split(/\s+/)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
  return lengths.length ? lengths : null;
}

/** Parse the total answer length shown in placeholders such as "◼️◼️◼️◼️ (4)" or "(3 3)". */
export function parseRungLength(placeholder) {
  const lengths = parseRungWordLengths(placeholder);
  return lengths ? lengths.reduce((sum, n) => sum + n, 0) : null;
}

/** Format a rung's target letter and word counts for display in the side panel. */
export function formatRungTarget(rung) {
  if (!rung || typeof rung !== 'object') return null;
  const wordLengths = Array.isArray(rung.wordLengths)
    ? rung.wordLengths.filter((n) => Number.isFinite(n) && n > 0)
    : [];
  const total =
    Number.isFinite(rung.length) && rung.length > 0
      ? rung.length
      : wordLengths.reduce((sum, n) => sum + n, 0);
  if (!total) return null;

  const letterLabel = `${total} ${total === 1 ? 'letter' : 'letters'}`;
  if (wordLengths.length > 1) {
    return `${letterLabel} (${wordLengths.length} words: ${wordLengths.join(', ')})`;
  }
  return `${letterLabel} (1 word)`;
}

/** Build a local YYYY-MM-DD key without UTC timezone drift. */
export function dateKeyFromParts(year, month, day) {
  return [
    String(year).padStart(4, '0'),
    String(month).padStart(2, '0'),
    String(day).padStart(2, '0')
  ].join('-');
}

/** True only for a real calendar date (rejects 2026-13-45 and 2026-02-30). */
export function isValidDateKey(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey ?? ''));
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
  );
}

/**
 * Extract a puzzle date from a URL like /2026/11/22 or from the site's
 * human-readable header like "Sun, November 22, 2026".
 */
export function parsePuzzleDate(url, headerText) {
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

/** Stable clue key: whitespace-normalized clue text with the current word as ^. */
export function stableClueKey(textWithCaret) {
  return normalizeText(textWithCaret);
}

export function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function addDays(dateKey, days) {
  if (!isValidDateKey(dateKey)) return null;
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return dateKeyFromParts(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function todayKey(now = new Date()) {
  return dateKeyFromParts(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Label for the primary puzzle tab: "Today" for today's puzzle, "Play" for archive puzzles. */
export function primaryTabLabel(state, now = new Date()) {
  if (!state) return 'Today';
  const date = state.date ?? parsePuzzleDate(state.url, '');
  if (date && date !== todayKey(now)) return 'Play';
  return 'Today';
}

/**
 * Consecutive-day streak ending today or yesterday.
 * `dates` is an iterable of YYYY-MM-DD keys for completed puzzles.
 */
export function computeStreak(dates, now = new Date()) {
  const unique = new Set([...(dates ?? [])].filter(Boolean));
  if (unique.size === 0) return 0;

  const today = todayKey(now);
  const yesterday = addDays(today, -1);
  let cursor = unique.has(today) ? today : unique.has(yesterday) ? yesterday : null;
  if (!cursor) return 0;

  let streak = 0;
  while (cursor && unique.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function computeStats(data, now = new Date()) {
  const records = Object.values(data?.puzzles ?? {}).filter(isRecord);
  const completed = records.filter((r) => r.completed || r.manuallyCompleted);
  const dates = completed.map((r) => r.date).filter((date) => typeof date === 'string' && date);
  const timed = completed.filter(
    (r) =>
      Number.isFinite(r.completedAt) &&
      Number.isFinite(r.startedAt) &&
      r.completedAt >= r.startedAt
  );
  const totalMs = timed.reduce((sum, r) => sum + (r.completedAt - r.startedAt), 0);

  return {
    completed: completed.length,
    streak: computeStreak(dates, now),
    averageMs: timed.length ? Math.round(totalMs / timed.length) : 0,
    hintFree: completed.filter((r) => (r.hintClicks ?? 0) === 0).length,
    notes: records.reduce(
      (sum, r) =>
        sum +
        (Array.isArray(r.rungs) ? r.rungs : isRecord(r.rungs) ? Object.values(r.rungs) : []).filter(
          (x) => typeof x?.note === 'string' && x.note.trim()
        ).length +
        Object.values(isRecord(r.clues) ? r.clues : {}).filter(
          (x) => isRecord(x) && x.status && x.status !== 'none'
        ).length,
      0
    )
  };
}

/**
 * Reconcile clue marks when the puzzle advances.
 * Only clues the extension detected as solved are pinned (with an answer).
 * A manually selected USED mark stays a normal, reversible status.
 */
export function reconcileClues({ existing = {}, current = [], vanishedKeys = [], solvedAnswers = [], activeChanged = false, completed = false, siteCompleted = false, now = Date.now() }) {
  const clues = {};

  current.forEach((clue, index) => {
    const prev = existing[clue.key];
    const pinned = prev?.pinned === true;
    // A revealed hint masks the green word in every wrong clue. Keep the last
    // known word so the length filter keeps working after a hint is used.
    const currentWord = normalizeText(clue.currentWord) || normalizeText(prev?.currentWord) || '';
    clues[clue.key] = {
      text: clue.text,
      currentWord,
      masked: clue.masked === true,
      faded: clue.faded === true,
      order: index,
      status: pinned ? 'used' : activeChanged ? 'none' : (prev?.status ?? 'none'),
      ...(pinned ? { pinned: true, answer: prev.answer, solvedAt: prev.solvedAt } : {})
    };
  });

  // Solved clues stay visible even after the site removes them from the bank.
  for (const [key, prev] of Object.entries(existing)) {
    if (prev?.pinned === true && !clues[key]) {
      clues[key] = { ...prev };
    }
  }

  solvedAnswers.forEach((answer, index) => {
    const key = vanishedKeys[index];
    if (!key) return;
    const prev = clues[key] ?? existing[key] ?? {};
    clues[key] = {
      text: prev.text ?? key,
      currentWord: prev.currentWord ?? '',
      order: prev.order ?? 999,
      status: 'used',
      pinned: true,
      answer,
      solvedAt: now
    };
  });

  if (activeChanged) {
    for (const clue of Object.values(clues)) {
      if (clue.pinned !== true) clue.status = 'none';
    }
  }

  // Clean up older records that also captured the site's "Used clues" section.
  const pinnedBases = new Set(
    Object.values(clues)
      .filter((clue) => clue.pinned === true)
      .map((clue) => normalizeText(String(clue.text ?? '').split('→')[0]))
  );
  for (const [key, clue] of Object.entries(clues)) {
    if (clue.pinned !== true && pinnedBases.has(normalizeText(String(clue.text ?? '').split('→')[0]))) {
      delete clues[key];
    }
  }

  // On a finished puzzle the site rewrites pending clues with their answers.
  // Only the site's own completion triggers this cleanup — a manual "Mark
  // complete" is reversible and must not destroy pending clues or marks.
  // `completed` remains accepted as a backwards-compatible alias.
  if (siteCompleted || completed) {
    for (const [key, clue] of Object.entries(clues)) {
      if (clue.pinned === true) continue;
      const answerMatch = String(clue.text ?? '').match(/→\s*([\p{L}\p{N}'’&\- ]+?)\s*$/u);
      if (answerMatch) {
        clues[key] = {
          ...clue,
          status: 'used',
          pinned: true,
          answer: normalizeText(answerMatch[1]),
          solvedAt: now
        };
      } else {
        delete clues[key];
      }
    }
  }

  return clues;
}

const SOUND_CLUE_RE = /\bsound\b|\/\s*[a-z]+\s*\//;

const LETTER_COUNT_WORDS = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  bigram: 2,
  digram: 2,
  trigram: 3
};

function parseLetterCount(token) {
  if (!token) return null;
  const normalized = token.toLowerCase();
  if (normalized in LETTER_COUNT_WORDS) return LETTER_COUNT_WORDS[normalized];
  if (/^pair\s+of\s+letters$/.test(normalized)) return 2;
  const num = Number(normalized);
  return Number.isInteger(num) && num >= 2 ? num : null;
}

const MULTI_LETTER_ADD_RE =
  /\b(?:add|insert|append|prepend|put)\s+(?:the\s+)?(two|three|four|five|six|seven|eight|nine|[2-9])\s+(?:(?:more|extra|new|other|additional)\s+)?letters\b/;

const MULTI_LETTER_DROP_RE =
  /\b(?:drop|remove|delete|lose)\s+(?:(?:the|its)\s+)?(?:(?:first|last|middle|final|initial|leading|trailing|outer|inner|extra|other|starting|ending)\s+)?(two|three|four|five|six|seven|eight|nine|[2-9])\s+(?:(?:first|last|middle|final|initial|leading|trailing|outer|inner|extra|other|starting|ending)\s+)?letters\b/;

const NGRAM_ADD_RE =
  /\b(?:add|insert|append|prepend|put)\s+(?:(?:a|the)\s+)?(bigram|digram|trigram|pair\s+of\s+letters)\b/;

const NGRAM_DROP_RE =
  /\b(?:drop|remove|delete|lose)\s+(?:(?:a|the|its)\s+)?(?:(?:first|last|middle|final|initial|leading|trailing)\s+)?(bigram|digram|trigram|pair\s+of\s+letters)\b/;

const PAIR_LETTER_DROP_RE =
  /\b(?:drop|remove|delete|lose)\s+(?:(?:the|its|both)\s+)?(?:first\s+and\s+last\s+letters?|(?:outside|outer|end)\s+letters)\b/;

const SINGLE_LETTER_ADD_RE =
  /\b(add|insert|append|prepend|put)\b[^.]{0,30}\bletter\b|\b(add|insert|append|prepend|put)\s+(?:(?:an?|the)\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:to|in|into|inside|onto|at|on|before|after|behind|and\s+(?!an?\s|the\s|another\s|['"“‘]?[a-z]['"”’]?\s+(?:to|in|into|inside|onto|at|on|before|after|behind)\b))(?:\b|$)|[,.]|$)/;

const SINGLE_LETTER_DROP_RE =
  /\b(drop|remove|delete|lose)\b[^.]{0,30}\bletter\b|\b(drop|remove|delete|lose)\s+(?:(?:an?|the)\s+(?:(?:first|last|second|third|middle|final|extra|other)\s+)?)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:from|in|of|off|out|on|at|before|after|and\s+(?!an?\s|the\s|another\s|['"“‘]?[a-z]['"”’]?\s+(?:from|in|of|off|out)\b))(?:\b|$)|[,.]|$)/;

const REPEAT_LETTER_RE =
  /\b(double|triple)\b[^.]{0,30}\bletter\b|\b(double|triple)\s+(?:(?:a|the)\s+(?:(?:first|last|middle)\s+)?)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:in|of|on|at|and\b)|[,.]|$)/;

const ADD_OP_RE =
  /\b(?:add|insert|append|prepend|put)\s+(?:(?:the|a|an|some|more|extra|new|other|additional|one|two|three|four|five|six|seven|eight|nine|[2-9])\s+){0,3}(?:letters?|vowels?|consonants?|prefix(?:es)?|suffix(?:es)?|bigrams?|digrams?|trigrams?|syllables?|words?|characters?|pair\s+of\s+letters|['"“‘][a-z]+['"”’]|[a-z](?=\s+(?:to|in|into|inside|onto|at|on|before|after|behind|and\b)|[,.]|$))/;

const DROP_OP_RE =
  /\b(?:drop|remove|delete|lose)\s+(?:(?:the|a|an|its|both|some|all|every|one|two|three|four|five|six|seven|eight|nine|[2-9]|first|last|second|third|middle|final|initial|leading|trailing|outer|outside|inner|end|extra|other|starting|ending)\s+){0,4}(?:letters?|vowels?|consonants?|prefix(?:es)?|suffix(?:es)?|bigrams?|digrams?|trigrams?|syllables?|words?|characters?|pair\s+of\s+letters|first\s+and\s+last\s+letters?|['"“‘][a-z]+['"”’]|[a-z](?=\s+(?:from|in|of|off|out|on|at|before|after|and\b)|[,.]|$))/;

const REPEAT_OP_RE =
  /\b(?:double|triple)\s+(?:(?:the|a|an|its|every|each|first|last|second|third|middle|final)\s+){0,3}(?:letters?|vowels?|consonants?|characters?|['"“‘][a-z]+['"”’]|[a-z](?=\s+(?:in|of|on|at|and\b)|[,.]|$))/;

const CHANGE_LETTER_RE =
  /\b(change|alter|swap|switch|replace)\b[^.]{0,40}\bletters?\b|\b(change|swap|switch|replace)\s+(?:the\s+)?(?:['"“‘][a-z]['"”’]|[a-z])\s+(?:in|of)\s+[^.]{1,30}\s+(?:to|into|with|for)\s+(?:an?\s+)?(?:['"“‘][a-z]['"”’]|[a-z])(?=\s|[,.]|$)/;

const REPLACED_BY_WORD_RE =
  /\b(?:to|into|with|for)\s+(?:(?:an?|the)\s+(?!letter\b|vowel\b|consonant\b|single\b|different\b|new\b|other\b|same\b)[a-z]{2,}\b|['"“‘][a-z]{2,}['"”’])/;

/**
 * Plain-English explanation of common Raddle clue phrasings.
 * Examples use unrelated words so they never reveal a puzzle answer.
 */
export function explainClue(text) {
  const clue = normalizeText(text);
  const lower = clue.toLowerCase();

  if (/\b(append|add|insert|prepend)\b[^.]{0,50}\/\s*[a-z]\s*\/\s*sound/.test(lower)) {
    return {
      label: 'Sound notation',
      text: '“/d/” means the sound, not the letter itself. Append/add means put that sound at the end of the word.',
      example: 'e.g. “fee” + /d/ sound → “feed”'
    };
  }
  if (/\bchange one letter\b/.test(lower)) {
    return {
      label: 'Swap one letter',
      text: 'Replace exactly one letter with another letter. The word keeps the same length.',
      example: 'e.g. CAT → COT'
    };
  }
  if (/\bchange the vowel sound\b/.test(lower)) {
    return {
      label: 'Vowel sound',
      text: 'Change a vowel so the word is pronounced differently. The spelling can change length.',
      example: 'e.g. “cot” → “cut”'
    };
  }
  if (/\b(add|append)\b[^.]{0,30}\bletter\b[^.]{0,20}\b(front|beginning|start)\b|\badd a letter to the front\b/.test(lower)) {
    return {
      label: 'Add to the front',
      text: 'Put one new letter at the beginning of the word.',
      example: 'e.g. AT → CAT'
    };
  }
  if (/\bdouble\b[^.]{0,30}\bletter\b/.test(lower) && /\breverse\b/.test(lower)) {
    return {
      label: 'Double & reverse',
      text: 'Write one letter twice, then read the letters backwards. The word gets one letter longer.',
      example: 'e.g. CAT double T → CATT → TTAC'
    };
  }
  if (/\b(double|triple)\b[^.]{0,30}\bletter\b/.test(lower)) {
    return {
      label: 'Double a letter',
      text: 'Write one letter twice (or three times). The word gets longer.',
      example: 'e.g. CAT double T → CATT'
    };
  }
  if (/\b(add|insert|append|prepend|put)\b[^.]{0,60}\banagram\b/.test(lower) && !SOUND_CLUE_RE.test(lower)) {
    return {
      label: 'Add then anagram',
      text: 'Add the new letter, then rearrange all the letters to make a different word.',
      example: 'e.g. CAT add R → CATR → CART'
    };
  }
  if (/\b(add|append|prepend|insert|put)\b[^.]{0,30}\b(bigram|digram)\b/.test(lower)) {
    if (/\b(front|beginning|start)\b/.test(lower)) {
      return {
        label: 'Bigram (2 letters)',
        text: 'A bigram is two letters in a row. Put two new letters at the beginning of the word.',
        example: 'e.g. AT → CHAT'
      };
    }
    if (/\b(end|back)\b/.test(lower)) {
      return {
        label: 'Bigram (2 letters)',
        text: 'A bigram is two letters in a row. Put two new letters at the end of the word.',
        example: 'e.g. CA → CART'
      };
    }
    return {
      label: 'Bigram (2 letters)',
      text: 'A bigram is two letters in a row. Add two new letters to the word.',
      example: 'e.g. AT → CHAT'
    };
  }
  if (/\b(add|append|prepend|insert|put)\b[^.]{0,30}\btrigram\b/.test(lower)) {
    return {
      label: 'Trigram (3 letters)',
      text: 'A trigram is three letters in a row. Add three new letters to the word.',
      example: 'e.g. AT → SPLAT'
    };
  }
  if (
    MULTI_LETTER_ADD_RE.test(lower) ||
    /\b(add|append|prepend|insert|put)\b[^.]{0,20}\bpair\s+of\s+letters\b/.test(lower)
  ) {
    return {
      label: 'Add multiple letters',
      text: 'Add that many new letters to the word. The word gets longer by that count.',
      example: 'e.g. AT + 2 → CHAT'
    };
  }
  if (/\binsert a letter\b/.test(lower)) {
    return {
      label: 'Insert a letter',
      text: 'Put one new letter somewhere inside the word.',
      example: 'e.g. CAT → CART'
    };
  }
  if (/\b(drop|remove|delete|lose)\b[^.]{0,60}\banagram\b/.test(lower) && !SOUND_CLUE_RE.test(lower)) {
    return {
      label: 'Drop then anagram',
      text: 'Remove a letter, then rearrange the letters that are left.',
      example: 'e.g. ABCD drop B → ACD → CAD'
    };
  }
  if (/\b(drop|remove|delete|lose)\b[^.]{0,60}\breverse\b/.test(lower) && !SOUND_CLUE_RE.test(lower)) {
    return {
      label: 'Drop & reverse',
      text: 'Remove the letter, then read the remaining letters backwards. The word gets shorter.',
      example: 'e.g. TRAM drop M → TRA → ART'
    };
  }
  if (PAIR_LETTER_DROP_RE.test(lower) && !SOUND_CLUE_RE.test(lower)) {
    return {
      label: 'Drop two letters',
      text: 'Remove both the first and last letters from the word. The word gets two letters shorter.',
      example: 'e.g. NAME → AM'
    };
  }
  if (SINGLE_LETTER_DROP_RE.test(lower) && !SOUND_CLUE_RE.test(lower)) {
    return {
      label: 'Drop a letter',
      text: 'Remove one letter from the word. The word gets one letter shorter.',
      example: 'e.g. CART → CAR'
    };
  }
  if (/\banagram\b/.test(lower)) {
    return {
      label: 'Anagram',
      text: 'Rearrange the same letters to make a different word.',
      example: 'e.g. LISTEN → SILENT'
    };
  }
  if (/^\s*reverse\b(?!\s+of\b)|\breverse\s+(?:the\s+)?letters\b|\band\s+reverse\s+it\b/.test(lower)) {
    return {
      label: 'Reverse',
      text: 'Read the letters backwards. The word keeps the same length.',
      example: 'e.g. STAR → RATS'
    };
  }
  if (/\b(shift|move|advance)\b[^.]{0,50}\balphabet\b/.test(lower)) {
    return {
      label: 'Alphabet shift',
      text: 'Shift each letter forward or back in the alphabet by the given number of steps. The word keeps the same length.',
      example: 'e.g. HAL + 1 → IBM'
    };
  }
  if (/\brhyme/.test(lower)) {
    return {
      label: 'Rhyme',
      text: 'The answer sounds like the word named in the clue.',
      example: 'e.g. GRAY → DAY'
    };
  }
  if (/_{3,}/.test(clue)) {
    return {
      label: 'Fill the blank',
      text: 'The blank stands for a missing word that completes the phrase.',
      example: 'e.g. “a ____ of tea” → “cup”'
    };
  }
  return null;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Conservative length check from clue wording only.
 * Returns fits: null when the wording is not a recognized transformation,
 * so we never guess about ambiguous clue types.
 */
export function analyzeClueLength(clueText, currentWord, targetLength) {
  const clue = normalizeText(clueText).toLowerCase();
  const source = normalizeText(currentWord);
  if (!clue || !source || !Number.isFinite(targetLength)) {
    return { fits: null, reason: null };
  }

  const sourceLength = [...source].filter((char) => !/\s/.test(char)).length;
  // Mask the current word so words like PUT, ADD, or DROP are not mistaken for clue verbs.
  const clueForMatch =
    sourceLength >= 2
      ? clue.replace(new RegExp(`\\b${escapeRegExp(source.toLowerCase())}\\b`, 'g'), '^')
      : clue;

  if (SOUND_CLUE_RE.test(clueForMatch)) {
    return { fits: null, reason: null };
  }

  const hasAdd =
    MULTI_LETTER_ADD_RE.test(clueForMatch) ||
    NGRAM_ADD_RE.test(clueForMatch) ||
    SINGLE_LETTER_ADD_RE.test(clueForMatch) ||
    ADD_OP_RE.test(clueForMatch);
  const hasDrop =
    PAIR_LETTER_DROP_RE.test(clueForMatch) ||
    MULTI_LETTER_DROP_RE.test(clueForMatch) ||
    NGRAM_DROP_RE.test(clueForMatch) ||
    SINGLE_LETTER_DROP_RE.test(clueForMatch) ||
    DROP_OP_RE.test(clueForMatch);
  const hasRepeat =
    REPEAT_LETTER_RE.test(clueForMatch) || REPEAT_OP_RE.test(clueForMatch);
  const lengthChangingOps = Number(hasAdd) + Number(hasDrop) + Number(hasRepeat);

  // Never guess when multiple length-changing operations appear together.
  if (lengthChangingOps > 1) {
    return { fits: null, reason: null };
  }

  let delta = null;
  let multiAddMatch = null;
  let multiDropMatch = null;

  if (lengthChangingOps === 0 && CHANGE_LETTER_RE.test(clueForMatch)) {
    if (!/\bone\s+letter\b/.test(clueForMatch) && REPLACED_BY_WORD_RE.test(clueForMatch)) {
      if (/\bletter\b/.test(clueForMatch)) {
        const minExpected = sourceLength + 1;
        if (targetLength < minExpected) {
          return { fits: false, reason: `at least ${minExpected} letters` };
        }
      }
      return { fits: null, reason: null };
    }
    delta = 0;
  } else if (
    (multiAddMatch = clueForMatch.match(MULTI_LETTER_ADD_RE) ?? clueForMatch.match(NGRAM_ADD_RE))
  ) {
    delta = parseLetterCount(multiAddMatch[1]);
  } else if (SINGLE_LETTER_ADD_RE.test(clueForMatch)) {
    delta = 1;
  } else if (REPEAT_LETTER_RE.test(clueForMatch)) {
    delta = /\btriple\b/.test(clueForMatch) ? 2 : 1;
  } else if (PAIR_LETTER_DROP_RE.test(clueForMatch)) {
    delta = -2;
  } else if (
    (multiDropMatch = clueForMatch.match(MULTI_LETTER_DROP_RE) ?? clueForMatch.match(NGRAM_DROP_RE))
  ) {
    const count = parseLetterCount(multiDropMatch[1]);
    delta = count === null ? null : -count;
  } else if (SINGLE_LETTER_DROP_RE.test(clueForMatch)) {
    delta = -1;
  } else if (lengthChangingOps === 0) {
    if (
      /\banagram\b/.test(clueForMatch) ||
      /\b(rearrange|reorder)\b/.test(clueForMatch) ||
      /\b(shift|move|advance)\b[^.]{0,40}\bletters?\b/.test(clueForMatch) ||
      /^\s*reverse\b(?!\s+of\b)|\breverse\s+(?:\^|(?:the\s+)?letters)\b|\band\s+reverse\s+it\b/.test(
        clueForMatch
      )
    ) {
      delta = 0;
    }
  }

  if (delta === null) return { fits: null, reason: null };

  const expected = sourceLength + delta;
  if (expected < 1) {
    return { fits: false, reason: 'fewer than 1 letter' };
  }
  return { fits: expected === targetLength, reason: `${expected} ${expected === 1 ? 'letter' : 'letters'}` };
}

const ORDINAL_POSITIONS = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
  sixth: 6,
  '6th': 6,
  seventh: 7,
  '7th': 7,
  eighth: 8,
  '8th': 8,
  ninth: 9,
  '9th': 9,
  tenth: 10,
  '10th': 10
};

const SHIFT_COUNT_WORDS = {
  one: 1,
  '1': 1,
  two: 2,
  '2': 2,
  three: 3,
  '3': 3,
  four: 4,
  '4': 4,
  five: 5,
  '5': 5,
  six: 6,
  '6': 6,
  seven: 7,
  '7': 7,
  eight: 8,
  '8': 8,
  nine: 9,
  '9': 9
};

const AMBIGUOUS_AN_WORDS = new Set(['LED', 'MIT', 'SAT', 'SEC', 'SOS', 'LAPD', 'NAACP', 'SEIU']);

function parseOrdinalPosition(token) {
  if (!token) return null;
  return ORDINAL_POSITIONS[token.toLowerCase()] ?? null;
}

function formatOrdinal(n) {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

function buildClueForMatch(clueText, currentWord, clueKey) {
  if (typeof clueKey === 'string' && clueKey.includes('^')) {
    return normalizeText(clueKey).toLowerCase();
  }
  const clue = normalizeText(clueText).toLowerCase();
  const source = normalizeText(currentWord);
  const sourceLength = [...source].filter((char) => !/\s/.test(char)).length;
  return sourceLength >= 2
    ? clue.replace(new RegExp(`\\b${escapeRegExp(source.toLowerCase())}\\b`, 'g'), '^')
    : clue;
}

function getCountedOps(clueForMatch) {
  const hasAdd =
    MULTI_LETTER_ADD_RE.test(clueForMatch) ||
    NGRAM_ADD_RE.test(clueForMatch) ||
    SINGLE_LETTER_ADD_RE.test(clueForMatch) ||
    ADD_OP_RE.test(clueForMatch);
  const hasDrop =
    PAIR_LETTER_DROP_RE.test(clueForMatch) ||
    MULTI_LETTER_DROP_RE.test(clueForMatch) ||
    NGRAM_DROP_RE.test(clueForMatch) ||
    SINGLE_LETTER_DROP_RE.test(clueForMatch) ||
    DROP_OP_RE.test(clueForMatch);
  const hasRepeat = REPEAT_LETTER_RE.test(clueForMatch) || REPEAT_OP_RE.test(clueForMatch);
  return { hasAdd, hasDrop, hasRepeat, lengthChangingOps: Number(hasAdd) + Number(hasDrop) + Number(hasRepeat) };
}

function resolvePositionedIndex(spec, length) {
  const token = spec.toLowerCase();
  if (token === 'first' || token === '1st') return length >= 1 ? 0 : -1;
  if (token === 'last' || token === 'final') return length >= 1 ? length - 1 : -1;
  if (token === 'middle') {
    if (length < 3 || length % 2 === 0) return -1;
    return Math.floor(length / 2);
  }
  const pos = parseOrdinalPosition(token);
  if (pos === null || pos > length) return -1;
  return pos - 1;
}

function shiftLetters(word, delta) {
  return [...word]
    .map((ch) => {
      const code = ch.charCodeAt(0) - 65;
      const next = ((code + delta) % 26 + 26) % 26;
      return String.fromCharCode(65 + next);
    })
    .join('');
}

/**
 * Smarter conservative clue elimination using length, named letters,
 * ordinal bounds, middle-letter parity, and unambiguous a/an articles.
 * Returns { fits: true | false | null, reason: string | null, kind: 'length' | 'letter' | 'parity' | 'article' | null }.
 */
export function analyzeClueFit(clueText, currentWord, targetLength, clueKey = null) {
  const source = normalizeText(currentWord);
  if (!clueText || !source) {
    return { fits: null, reason: null, kind: null };
  }

  const lengthVerdict = Number.isFinite(targetLength)
    ? analyzeClueLength(clueText, currentWord, targetLength)
    : { fits: null, reason: null };

  if (lengthVerdict.fits === false) {
    return { fits: false, reason: lengthVerdict.reason, kind: 'length' };
  }

  const sourceLength = [...source].filter((char) => !/\s/.test(char)).length;
  const sourceLetters = source.toUpperCase().replace(/[^A-Z]/g, '');
  const clueForMatch = buildClueForMatch(clueText, currentWord, clueKey);

  // 1. Unambiguous a / an article mismatch right before the placeholder.
  if (typeof clueKey === 'string' && clueKey.includes('^')) {
    const rawFirstToken = source.split(/\s+/)[0] ?? '';
    if (!/\d/.test(rawFirstToken)) {
      const firstWord = rawFirstToken.toUpperCase().replace(/[^A-Z]/g, '');
      const hasAn = /(?:(?:^|["'“‘(])An|(?<![/'“‘(-])\ban)\s+\^/.test(clueKey);
      const hasA = /(?:(?:^|["'“‘(])A|(?<![/'“‘(-])\ba)\s+\^(?!\s*\/)/.test(clueKey);

      if (
        hasAn &&
        firstWord.length >= 3 &&
        (/^[BCDGJKPQTVWZ]/.test(firstWord) ||
          (/^(?:[FLMNRS]|FL|FR|SC|SH|SK|SL|SM|SN|SP|ST|SW)[AEIOU]/.test(firstWord) &&
            !AMBIGUOUS_AN_WORDS.has(firstWord)))
      ) {
        return { fits: false, reason: `“an” doesn't fit ${source}`, kind: 'article' };
      }

      if (
        hasA &&
        firstWord.length >= 2 &&
        (/^[AI]/.test(firstWord) || /^E(?![UW])/.test(firstWord) || /^O(?!N[CE]\b|UI)/.test(firstWord))
      ) {
        return { fits: false, reason: `“a” doesn't fit ${source}`, kind: 'article' };
      }
    }
  }

  if (!SOUND_CLUE_RE.test(clueForMatch)) {
    // 2. Middle-letter parity check.
    if (
      /\b(?:drop|remove|delete|lose|change|alter|swap|switch|replace|double|triple|move)\s+(?:the|its)\s+middle\s+letter\b/.test(
        clueForMatch
      ) &&
      (sourceLength < 3 || sourceLength % 2 === 0)
    ) {
      return {
        fits: false,
        reason: `${source} (${sourceLength} letters) has no single middle letter`,
        kind: 'parity'
      };
    }

    // 3. Ordinal out-of-bounds check.
    const ordinalMatch = clueForMatch.match(
      /\b(?:drop|remove|delete|lose|change|alter|swap|switch|replace|double|triple|move)\s+(?:the|its)\s+(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|[4-9]th|10th)\s+letter\b/
    );
    if (ordinalMatch) {
      const pos = parseOrdinalPosition(ordinalMatch[1]);
      if (pos !== null && pos > sourceLength) {
        return {
          fits: false,
          reason: `${source} has only ${sourceLength} ${sourceLength === 1 ? 'letter' : 'letters'}`,
          kind: 'letter'
        };
      }
    }

    // 4. Missing named letter check (ASCII single/multi-word sources only).
    if (sourceLetters.length === sourceLength) {
      const requiredLetters = [];
      const dropNamed = clueForMatch.match(
        /\b(?:drop|remove|delete|lose)\s+(?:(?:a|an|the|one|both|all|every)\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:from|in|of|off|out|and\b)|[,.]|$)/
      );
      if (dropNamed) requiredLetters.push(dropNamed[1] ?? dropNamed[2]);

      const repeatNamed = clueForMatch.match(
        /\b(?:double|triple)\s+(?:(?:a|an|the)\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:in|of|on|at|and\b)|[,.]|$)/
      );
      if (repeatNamed) requiredLetters.push(repeatNamed[1] ?? repeatNamed[2]);

      const changeNamed = clueForMatch.match(
        /\b(?:change|alter|swap|switch|replace)\s+(?:the\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))\s+(?:in|of)\s+\^/
      );
      if (changeNamed) requiredLetters.push(changeNamed[1] ?? changeNamed[2]);

      const swapPair = clueForMatch.match(
        /\bswap\s+(?:the\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))\s+and\s+(?:the\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))\s+(?:in|of)\s+\^/
      );
      if (swapPair) {
        requiredLetters.push(swapPair[1] ?? swapPair[2], swapPair[3] ?? swapPair[4]);
      }

      const moveNamed = clueForMatch.match(
        /\bmove\s+(?:the\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))\s+(?:in|of|from)\s+\^/
      );
      if (moveNamed) requiredLetters.push(moveNamed[1] ?? moveNamed[2]);

      for (const rawChar of requiredLetters) {
        if (!rawChar) continue;
        const ch = rawChar.toUpperCase();
        if (!sourceLetters.includes(ch)) {
          return { fits: false, reason: `${source} has no ${ch}`, kind: 'letter' };
        }
      }
    }
  }

  if (lengthVerdict.fits !== null) {
    return { fits: lengthVerdict.fits, reason: lengthVerdict.reason, kind: 'length' };
  }
  return { fits: null, reason: null, kind: null };
}

const HAS_REVERSE_RE =
  /^\s*reverse\b(?!\s+of\b)|\breverse\s+(?:\^|(?:the\s+)?letters)\b|\b(?:and|then)\s+reverse(?:\s+it)?\b|,\s*reverse\b(?!\s+of\b)/;

/**
 * Preview deterministic mechanical letter transformations from clue wording.
 * Never reads or guesses answers; returns { result, note } or null when ambiguous.
 */
export function previewClueTransform(clueText, currentWord, clueKey = null) {
  const source = normalizeText(currentWord);
  if (!source || /\s/.test(source) || !/^[A-Za-z]+$/.test(source)) return null;

  const upper = source.toUpperCase();
  const clueForMatch = buildClueForMatch(clueText, currentWord, clueKey);
  if (SOUND_CLUE_RE.test(clueForMatch)) return null;

  const { lengthChangingOps } = getCountedOps(clueForMatch);
  if (lengthChangingOps > 1) return null;

  const hasAnagram = /\banagram\b|\b(rearrange|reorder)\b/.test(clueForMatch);
  const hasReverse = HAS_REVERSE_RE.test(clueForMatch);
  if (hasAnagram && hasReverse) return null;

  let working = null;
  let note = null;
  let alreadyReversed = false;
  let isPureAnagram = false;

  // 1. Alphabet shift.
  const shiftMatch = clueForMatch.match(
    /\b(?:shift|move|advance)\b[^.]{0,40}\balphabet\b/
  );
  if (shiftMatch && lengthChangingOps === 0) {
    const dir = /\b(back|backward|backwards|left|earlier|down|previous)\b/.test(clueForMatch)
      ? -1
      : /\b(forward|forwards|right|later|up|ahead|next)\b/.test(clueForMatch)
        ? 1
        : 0;
    const countToken = clueForMatch.match(
      /\b(one|two|three|four|five|six|seven|eight|nine|[1-9])\s+(?:spaces?|places?|letters?|steps?|spots?)\b/
    )?.[1];
    const count = countToken ? SHIFT_COUNT_WORDS[countToken] : null;
    if (dir !== 0 && count) {
      working = shiftLetters(upper, dir * count);
      note = `shift ${dir > 0 ? '+' : '-'}${count}`;
    }
  }

  // 2. Move first letter to end / last letter to front.
  if (working === null && lengthChangingOps === 0) {
    if (/\bmove\s+(?:the\s+|its\s+)?first\s+letter\b[^.]{0,30}\b(?:to\s+the\s+end|to\s+the\s+back|end)\b/.test(clueForMatch)) {
      working = upper.slice(1) + upper[0];
      note = 'move first letter to end';
    } else if (
      /\bmove\s+(?:the\s+|its\s+)?(?:last|final)\s+letter\b[^.]{0,30}\b(?:to\s+the\s+(?:front|beginning|start)|front|beginning|start)\b/.test(
        clueForMatch
      )
    ) {
      working = upper[upper.length - 1] + upper.slice(0, -1);
      note = 'move last letter to front';
    }
  }

  // 3. Change positioned or unique named letter to a named letter.
  if (working === null && lengthChangingOps === 0) {
    const changePosMatch = clueForMatch.match(
      /\b(?:change|alter|swap|switch|replace)\s+(?:the\s+|its\s+)(first|last|final|middle|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|[4-9]th|10th)\s+letter\b[^.]{0,30}\b(?:to|into|with|for)\s+(?:(?:an?|the)\s+)?(?:['"“‘]([a-z])['"”’]|([a-z])(?=\s+(?:and|then|to|in|for|or)\b|[,.]|$))/
    );
    const changeNamedMatch =
      !changePosMatch &&
      clueForMatch.match(
        /\b(?:change|alter|swap|switch|replace)\s+(?:the\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))\s+(?:in|of)\s+\^[^.]{0,20}\b(?:to|into|with|for)\s+(?:(?:an?|the)\s+)?(?:['"“‘]([a-z])['"”’]|([a-z])(?=\s+(?:and|then|to|in|for|or)\b|[,.]|$))/
      );
    if (changePosMatch) {
      const idx = resolvePositionedIndex(changePosMatch[1], upper.length);
      const replacement = (changePosMatch[2] ?? changePosMatch[3])?.toUpperCase();
      if (idx >= 0 && replacement) {
        const oldChar = upper[idx];
        working = upper.slice(0, idx) + replacement + upper.slice(idx + 1);
        const label =
          changePosMatch[1] === 'middle'
            ? 'middle'
            : changePosMatch[1] === 'last' || changePosMatch[1] === 'final'
              ? 'last'
              : formatOrdinal(idx + 1);
        note = `change ${label} letter ${oldChar}→${replacement}`;
      }
    } else if (changeNamedMatch) {
      const target = (changeNamedMatch[1] ?? changeNamedMatch[2])?.toUpperCase();
      const replacement = (changeNamedMatch[3] ?? changeNamedMatch[4])?.toUpperCase();
      if (target && replacement) {
        const occurrences = [...upper].filter((c) => c === target).length;
        if (occurrences === 1 || (occurrences > 1 && hasAnagram)) {
          const idx = upper.indexOf(target);
          working = upper.slice(0, idx) + replacement + upper.slice(idx + 1);
          note = `change ${target}→${replacement}`;
        }
      }
    }
  }

  // 4. Drop transformations.
  if (working === null) {
    if (PAIR_LETTER_DROP_RE.test(clueForMatch) && upper.length > 2) {
      working = upper.slice(1, -1);
      note = 'drop first & last';
    } else {
      const dropFirstN = clueForMatch.match(
        /\b(?:drop|remove|delete|lose)\s+(?:the\s+|its\s+)?(?:first|initial|leading|starting)\s+(two|three|four|five|six|seven|eight|nine|[2-9])\s+letters\b/
      );
      const dropLastN = clueForMatch.match(
        /\b(?:drop|remove|delete|lose)\s+(?:the\s+|its\s+)?(?:last|final|trailing|ending)\s+(two|three|four|five|six|seven|eight|nine|[2-9])\s+letters\b/
      );
      const dropPos = clueForMatch.match(
        /\b(?:drop|remove|delete|lose)\s+(?:the\s+|its\s+)(first|last|final|middle|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|[4-9]th|10th)\s+letter\b/
      );
      const dropNamed = clueForMatch.match(
        /\b(?:drop|remove|delete|lose)\s+(?:(?:a|an|the|one)\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:from|in|of|off|out|and\b)|[,.]|$)/
      );
      if (dropFirstN) {
        const count = parseLetterCount(dropFirstN[1]);
        if (count && count < upper.length) {
          working = upper.slice(count);
          note = `drop first ${count}`;
        }
      } else if (dropLastN) {
        const count = parseLetterCount(dropLastN[1]);
        if (count && count < upper.length) {
          working = upper.slice(0, upper.length - count);
          note = `drop last ${count}`;
        }
      } else if (dropPos) {
        const idx = resolvePositionedIndex(dropPos[1], upper.length);
        if (idx >= 0 && upper.length > 1) {
          const label =
            dropPos[1] === 'middle'
              ? 'middle'
              : dropPos[1] === 'last' || dropPos[1] === 'final'
                ? 'last'
                : formatOrdinal(idx + 1);
          working = upper.slice(0, idx) + upper.slice(idx + 1);
          note = `drop ${label} letter (${upper[idx]})`;
        }
      } else if (dropNamed) {
        const target = (dropNamed[1] ?? dropNamed[2])?.toUpperCase();
        if (target && upper.length > 1) {
          const occurrences = [...upper].filter((c) => c === target).length;
          if (occurrences === 1 || (occurrences > 1 && hasAnagram)) {
            const idx = upper.indexOf(target);
            working = upper.slice(0, idx) + upper.slice(idx + 1);
            note = `drop ${target}`;
          }
        }
      }
    }
  }

  // 5. Add / prepend / append named single letter.
  if (working === null) {
    const addNamed = clueForMatch.match(
      /\b(add|insert|append|prepend|put)\s+(?:(?:an?|the)\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:to|in|into|inside|onto|at|on|before|after|behind|and\b)|[,.]|$)/
    );
    if (addNamed) {
      const verb = addNamed[1];
      const ch = (addNamed[2] ?? addNamed[3])?.toUpperCase();
      if (ch) {
        const toFront =
          verb === 'prepend' ||
          /\b(?:to\s+the\s+(?:front|beginning|start)|at\s+the\s+(?:front|beginning|start)|before\s+\^)\b/.test(
            clueForMatch
          );
        const toEnd =
          verb === 'append' ||
          /\b(?:to\s+the\s+(?:end|back)|at\s+the\s+(?:end|back)|after\s+\^|behind\s+\^)\b/.test(
            clueForMatch
          );
        if (toFront && !toEnd) {
          working = ch + upper;
          note = `add ${ch} to front`;
        } else if (toEnd && !toFront) {
          working = upper + ch;
          note = `add ${ch} to end`;
        } else if (hasAnagram) {
          working = upper + ch;
          note = `add ${ch}`;
        }
      }
    }
  }

  // 6. Double / triple positioned or unique named letter.
  if (working === null) {
    const repeatPos = clueForMatch.match(
      /\b(double|triple)\s+(?:the\s+|its\s+)(first|last|final|middle|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|1st|2nd|3rd|[4-9]th|10th)\s+letter\b/
    );
    const repeatNamed =
      !repeatPos &&
      clueForMatch.match(
        /\b(double|triple)\s+(?:(?:a|an|the)\s+)?(?:letter\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:in|of|on|at|and\b)|[,.]|$)/
      );
    if (repeatPos) {
      const idx = resolvePositionedIndex(repeatPos[2], upper.length);
      const count = repeatPos[1] === 'triple' ? 3 : 2;
      if (idx >= 0) {
        working = upper.slice(0, idx) + upper[idx].repeat(count) + upper.slice(idx + 1);
        note = `${repeatPos[1]} ${upper[idx]}`;
      }
    } else if (repeatNamed) {
      const target = (repeatNamed[2] ?? repeatNamed[3])?.toUpperCase();
      const count = repeatNamed[1] === 'triple' ? 3 : 2;
      if (target) {
        const occurrences = [...upper].filter((c) => c === target).length;
        if (occurrences === 1 || (occurrences > 1 && hasAnagram)) {
          const idx = upper.indexOf(target);
          working = upper.slice(0, idx) + target.repeat(count) + upper.slice(idx + 1);
          note = `${repeatNamed[1]} ${target}`;
        }
      }
    }
  }

  // 7. Pure reverse or pure anagram.
  if (working === null && lengthChangingOps === 0 && !CHANGE_LETTER_RE.test(clueForMatch)) {
    if (hasReverse) {
      working = [...upper].reverse().join('');
      note = 'reversed';
      alreadyReversed = true;
    } else if (hasAnagram) {
      working = upper;
      note = 'anagram';
      isPureAnagram = true;
    }
  }

  if (working === null) return null;

  if (hasReverse && !alreadyReversed) {
    working = [...working].reverse().join('');
    note = `${note}, then reverse`;
  }
  if (hasAnagram) {
    return {
      result: [...working].sort().join(' '),
      note: isPureAnagram ? 'anagram letters' : `${note} (${working}), then anagram`
    };
  }
  return { result: working, note };
}

/**
 * Describe an offline anagram lookup query for a clue, reusing the same
 * transformation matchers as analyzeClueLength / previewClueTransform.
 * Returns null when the clue is not an anagram clue or is too open-ended.
 */
export function describeAnagramQuery(clueText, currentWord, clueKey = null) {
  const source = normalizeText(currentWord);
  if (!source || /\s/.test(source) || !/^[A-Za-z]+$/.test(source)) return null;

  const upper = source.toUpperCase();
  const clueForMatch = buildClueForMatch(clueText, currentWord, clueKey);
  if (SOUND_CLUE_RE.test(clueForMatch)) return null;

  const hasAnagram = /\banagram\b|\b(rearrange|reorder)\b/.test(clueForMatch);
  const hasReverse = HAS_REVERSE_RE.test(clueForMatch);
  if (!hasAnagram || hasReverse) return null;

  const { hasAdd, hasDrop, hasRepeat, lengthChangingOps } = getCountedOps(clueForMatch);
  if (lengthChangingOps > 1) return null;

  // Case 1: Deterministic transform + anagram, or pure anagram.
  const preview = previewClueTransform(clueText, currentWord, clueKey);
  if (preview) {
    const pool = preview.result.replace(/\s+/g, '');
    const isPure = preview.note === 'anagram letters';
    return {
      mode: 'exact',
      pool,
      exclude: isPure ? upper : null,
      label: preview.note
    };
  }

  // Case 2: Unspecified drop 1 letter + anagram.
  if (hasDrop && SINGLE_LETTER_DROP_RE.test(clueForMatch) && upper.length >= 3) {
    return {
      mode: 'drop-one',
      base: upper,
      exclude: null,
      label: 'drop 1 letter, then anagram'
    };
  }

  // Case 3: Unspecified drop 2 letters / bigram + anagram.
  const multiDropMatch =
    clueForMatch.match(MULTI_LETTER_DROP_RE) ?? clueForMatch.match(NGRAM_DROP_RE);
  if (
    hasDrop &&
    multiDropMatch &&
    parseLetterCount(multiDropMatch[1]) === 2 &&
    upper.length >= 4 &&
    upper.length <= 10
  ) {
    return {
      mode: 'drop-two',
      base: upper,
      exclude: null,
      label: 'drop 2 letters, then anagram'
    };
  }

  // Case 4: Unspecified add 1 letter + anagram.
  if (hasAdd && SINGLE_LETTER_ADD_RE.test(clueForMatch)) {
    return {
      mode: 'add-one',
      base: upper,
      exclude: null,
      label: 'add 1 letter, then anagram'
    };
  }

  // Case 5: Unspecified change 1 letter + anagram.
  if (
    lengthChangingOps === 0 &&
    CHANGE_LETTER_RE.test(clueForMatch) &&
    (/\bone\s+letter\b/.test(clueForMatch) || !REPLACED_BY_WORD_RE.test(clueForMatch))
  ) {
    return {
      mode: 'change-one',
      base: upper,
      exclude: upper,
      label: 'change 1 letter, then anagram'
    };
  }

  // Case 6: Unspecified double 1 letter + anagram.
  if (hasRepeat && REPEAT_LETTER_RE.test(clueForMatch) && !/\btriple\b/.test(clueForMatch)) {
    return {
      mode: 'double-one',
      base: upper,
      exclude: null,
      label: 'double 1 letter, then anagram'
    };
  }

  return null;
}

/**
 * When the site's hint has revealed the right clue, every wrong clue is faded
 * and its green word is masked. The single clue left untouched is the one the
 * hint points to; return its key so the panel can highlight it.
 */
export function findRevealedClueKey(clues) {
  const pending = Object.entries(clues ?? {}).filter(
    ([, clue]) => isRecord(clue) && clue.pinned !== true
  );
  if (!pending.length) return null;
  const ruledOut = pending.filter(([, clue]) => clue.faded === true || clue.masked === true);
  if (!ruledOut.length) return null;
  const candidates = pending.filter(([, clue]) => clue.faded !== true && clue.masked !== true);
  return candidates.length === 1 ? candidates[0][0] : null;
}

/** Pending clues in site order, solved clues below them in solve order. */
export function sortCluesForDisplay(entries) {
  return [...entries].sort((a, b) => {
    const pinnedA = a[1]?.pinned === true;
    const pinnedB = b[1]?.pinned === true;
    if (pinnedA !== pinnedB) return pinnedA ? 1 : -1;
    if (pinnedA) {
      const solvedA = Number(a[1]?.solvedAt ?? a[1]?.order ?? 0);
      const solvedB = Number(b[1]?.solvedAt ?? b[1]?.order ?? 0);
      return solvedA - solvedB;
    }
    return Number(a[1]?.order ?? 999) - Number(b[1]?.order ?? 999);
  });
}

/**
 * Streak state for the reminder alarm. A day counts only as completed solves,
 * matching the Stats view.
 */
export function getStreakStatus(data, now = new Date()) {
  const today = todayKey(now);
  const records = Object.values(data?.puzzles ?? {}).filter(isRecord);
  const completed = records.filter((r) => r.completed || r.manuallyCompleted);
  const dates = completed.map((r) => r.date).filter((date) => typeof date === 'string' && date);
  return {
    today,
    streak: computeStreak(dates, now),
    playedToday: completed.some((r) => r.date === today)
  };
}

/** Accept only a real 24-hour HH:MM value (imported settings are untrusted). */
export function isValidReminderTime(time) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(time ?? ''));
}

export const CLUE_STATUS_ORDER = ['none', 'candidate', 'ruled', 'used'];

// Derived from DEFAULT_SETTINGS so a new setting is never silently dropped on import.
const IMPORT_SETTING_TYPES = Object.fromEntries(
  Object.entries(DEFAULT_SETTINGS).map(([key, value]) => [key, typeof value])
);

function sanitizeRungEntry(rung) {
  const entry = isRecord(rung) ? rung : {};
  return {
    ...(typeof entry.guess === 'string' ? { guess: entry.guess.slice(0, 500) } : {}),
    ...(typeof entry.note === 'string' ? { note: entry.note.slice(0, 5000) } : {}),
    ...(Number.isFinite(entry.startedAt) && entry.startedAt >= 0 ? { startedAt: entry.startedAt } : {}),
    ...(Number.isFinite(entry.solvedAt) && entry.solvedAt >= 0 ? { solvedAt: entry.solvedAt } : {}),
    ...(Number.isFinite(entry.elapsedMs) && entry.elapsedMs >= 0 ? { elapsedMs: entry.elapsedMs } : {})
  };
}

/** Coerce one imported puzzle record into the shapes the panel writes. */
export function normalizeImportedRecord(record) {
  const normalized = {
    completed: record.completed === true,
    manuallyCompleted: record.manuallyCompleted === true
  };

  for (const field of ['key', 'date', 'theme', 'themeSlug', 'fromWord', 'toWord', 'direction']) {
    if (typeof record[field] === 'string') normalized[field] = record[field];
  }
  for (const field of [
    'num',
    'startedAt',
    'completedAt',
    'updatedAt',
    'hintClicks',
    'lastActiveIndex',
    'celebratedAt',
    'activeIndex',
    'rungCount'
  ]) {
    if (Number.isFinite(record[field])) normalized[field] = record[field];
  }

  // rungs is persisted as an index-keyed array; accept only sane entries and
  // preserve numeric indices when importing legacy object-shaped rungs.
  let rungs = [];
  if (Array.isArray(record.rungs)) {
    rungs = record.rungs.slice(0, 100).map(sanitizeRungEntry);
  } else if (isRecord(record.rungs)) {
    const indexed = new Map();
    let maxIndex = -1;
    for (const [k, v] of Object.entries(record.rungs)) {
      if (!/^(0|[1-9]\d?)$/.test(k)) continue;
      const idx = Number(k);
      indexed.set(idx, sanitizeRungEntry(v));
      if (idx > maxIndex) maxIndex = idx;
    }
    rungs = Array.from({ length: maxIndex + 1 }, (_, i) => indexed.get(i) ?? {});
  }
  normalized.rungs = rungs;

  const clues = {};
  for (const [clueKey, clue] of Object.entries(isRecord(record.clues) ? record.clues : {})) {
    if (UNSAFE_KEYS.has(clueKey) || !isRecord(clue)) continue;
    clues[clueKey.slice(0, 500)] = {
      text: typeof clue.text === 'string' ? clue.text.slice(0, 2000) : '',
      currentWord: typeof clue.currentWord === 'string' ? clue.currentWord.slice(0, 200) : '',
      status: CLUE_STATUS_ORDER.includes(clue.status) ? clue.status : 'none',
      ...(clue.pinned === true ? { pinned: true } : {}),
      ...(typeof clue.answer === 'string' ? { answer: clue.answer.slice(0, 200) } : {}),
      ...(Number.isFinite(clue.order) ? { order: clue.order } : {}),
      ...(Number.isFinite(clue.solvedAt) ? { solvedAt: clue.solvedAt } : {})
    };
  }
  normalized.clues = clues;
  return normalized;
}

/** Validate an untrusted import payload before it is merged into storage. */
export function sanitizeImportedData(parsed) {
  if (!isRecord(parsed)) {
    throw new Error('Not a Raddle Companion export');
  }
  if (!isRecord(parsed.puzzles)) {
    throw new Error('Invalid puzzles in export');
  }

  const puzzles = {};
  let puzzleCount = 0;
  for (const [key, record] of Object.entries(parsed.puzzles)) {
    if (UNSAFE_KEYS.has(key)) continue;
    if (!isRecord(record)) continue;
    puzzleCount += 1;
    if (puzzleCount > 10_000) throw new Error('Too many puzzles in export');
    puzzles[key] = normalizeImportedRecord(record);
  }

  const raw = isRecord(parsed.settings) ? parsed.settings : {};
  const settings = {};
  for (const [key, type] of Object.entries(IMPORT_SETTING_TYPES)) {
    if (typeof raw[key] !== type) continue;
    if (key === 'reminderTime' && !isValidReminderTime(raw[key])) continue;
    settings[key] = raw[key];
  }
  return { settings, puzzles };
}

/** Compute the next local occurrence time for a HH:MM reminder. */
export function nextReminderTime(time, now = new Date()) {
  const value = isValidReminderTime(time) ? time : DEFAULT_SETTINGS.reminderTime;
  const [hours, minutes] = value.split(':').map(Number);

  const when = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hours,
    minutes,
    0,
    0
  );
  if (when.getTime() <= now.getTime()) {
    when.setDate(when.getDate() + 1);
  }
  return when.getTime();
}

export function puzzleUrl(dateKey) {
  const date = String(dateKey ?? '');
  // Archive metadata is remote input; never build a link from arbitrary text.
  if (!isValidDateKey(date)) return RADDLE_ORIGIN;
  return `${RADDLE_ORIGIN}/${date.replaceAll('-', '/')}`;
}

/**
 * Shape-check a puzzle state before trusting it: it is page-derived input that
 * drives storage writes and rendering.
 */
export function isValidPuzzleState(state) {
  if (!isRecord(state)) return false;
  if (typeof state.key !== 'string' || !state.key || state.key.length > 200) return false;
  if (UNSAFE_KEYS.has(state.key)) return false;
  if (state.rungs != null && (!Array.isArray(state.rungs) || state.rungs.length > 100)) return false;
  if (state.clues != null && (!Array.isArray(state.clues) || state.clues.length > 500)) return false;
  if (state.num != null && !Number.isFinite(state.num)) return false;
  if (state.activeIndex != null && !Number.isInteger(state.activeIndex)) return false;
  return true;
}

/** Check whether a tab's committed or pending URL belongs to raddle.quest. */
export function isRaddleTab(tab) {
  for (const raw of [tab?.url, tab?.pendingUrl]) {
    if (!raw) continue;
    try {
      if (new URL(String(raw)).origin === RADDLE_ORIGIN) return true;
    } catch (_) {
      // Ignore malformed URLs.
    }
  }
  return false;
}

/** Pick an existing raddle.quest tab, preferring the active tab in the requested window. */
export function pickRaddleTab(tabs, windowId) {
  const raddleTabs = (tabs ?? []).filter(isRaddleTab);
  if (!raddleTabs.length) return null;
  return (
    raddleTabs.find((tab) => tab.windowId === windowId && tab.active) ??
    raddleTabs.find((tab) => tab.windowId === windowId) ??
    raddleTabs[0]
  );
}

// ---------------------------------------------------------------------------
// Candidate validator (checks a USER'S guess against visible clue constraints)
// Never reveals answers; only reports whether the guess is mechanically plausible.
// ---------------------------------------------------------------------------

export function normalizeGuess(value) {
  return String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
}

export function letterSignature(value) {
  return [...normalizeGuess(value).replace(/[^A-Z]/g, '')].sort().join('');
}

function countLetterDiff(a, b) {
  if (a.length !== b.length) return null;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) diff += 1;
  return diff;
}

function letterCounts(str) {
  const counts = new Array(26).fill(0);
  for (const ch of str) {
    const code = ch.charCodeAt(0) - 65;
    if (code >= 0 && code < 26) counts[code] += 1;
  }
  return counts;
}

function isSubMultiset(small, big) {
  const s = letterCounts(small);
  const b = letterCounts(big);
  for (let i = 0; i < 26; i += 1) {
    if (s[i] > b[i]) return false;
  }
  return true;
}

function multisetOverlap(a, b) {
  const ca = letterCounts(a);
  const cb = letterCounts(b);
  let overlap = 0;
  for (let i = 0; i < 26; i += 1) {
    overlap += Math.min(ca[i], cb[i]);
  }
  return overlap;
}

export function validateCandidateAgainstClue({ candidate, clueText, currentWord, targetLength, clueKey = null }) {
  const guess = normalizeGuess(candidate);
  const source = normalizeGuess(currentWord);
  const checks = [];
  if (!guess) return { guess, checks, ok: null };

  const guessLetters = guess.replace(/[^A-Z]/g, '');
  const sourceLetters = source.replace(/[^A-Z]/g, '');

  if (Number.isFinite(targetLength) && targetLength > 0) {
    const ok = guessLetters.length === targetLength;
    checks.push({
      ok,
      label: ok ? `Length matches (${targetLength})` : `Length is ${guessLetters.length}, needs ${targetLength}`
    });
  }

  const preview = previewClueTransform(clueText, currentWord, clueKey);
  if (preview) {
    const previewSig = letterSignature(preview.result);
    const guessSig = letterSignature(guessLetters);
    if (preview.note.includes('anagram')) {
      const notSource = preview.note === 'anagram letters' && sourceLetters ? guessLetters !== sourceLetters : true;
      const ok = guessSig === previewSig && notSource;
      checks.push({
        ok,
        label: ok ? 'Uses the right letters for this anagram' : `Letters don't match the anagram pool (${preview.result})`
      });
    } else {
      const expected = normalizeGuess(preview.result).replace(/[^A-Z]/g, '');
      const ok = guessLetters === expected;
      if (preview.note === 'reversed') {
        checks.push({ ok, label: ok ? 'Correct reversal' : 'Not the reverse of the source word' });
      } else if (preview.note.startsWith('shift')) {
        checks.push({ ok, label: ok ? `Matches the shift (${preview.note})` : `Expected ${preview.result} (${preview.note})` });
      } else if (preview.note.startsWith('move')) {
        checks.push({ ok, label: ok ? `Matches the move (${preview.note})` : `Expected ${preview.result} (${preview.note})` });
      } else {
        checks.push({ ok, label: ok ? `Matches the transformation (${preview.note})` : `Expected ${preview.result} (${preview.note})` });
      }
    }
  } else {
    const anagramQuery = describeAnagramQuery(clueText, currentWord, clueKey);
    const analysis = analyzeClueLength(clueText, currentWord, guessLetters.length || targetLength);
    if (anagramQuery && sourceLetters) {
      if (anagramQuery.mode === 'drop-one') {
        const ok = guessLetters.length === sourceLetters.length - 1 && isSubMultiset(guessLetters, sourceLetters);
        checks.push({ ok, label: ok ? 'Valid 1-letter drop + anagram' : 'Must use letters from the source word with 1 dropped' });
      } else if (anagramQuery.mode === 'drop-two') {
        const ok = guessLetters.length === sourceLetters.length - 2 && isSubMultiset(guessLetters, sourceLetters);
        checks.push({ ok, label: ok ? 'Valid 2-letter drop + anagram' : 'Must use letters from the source word with 2 dropped' });
      } else if (anagramQuery.mode === 'add-one') {
        const ok = guessLetters.length === sourceLetters.length + 1 && isSubMultiset(sourceLetters, guessLetters);
        checks.push({ ok, label: ok ? 'Valid 1-letter addition + anagram' : 'Must keep all source letters plus 1 added letter' });
      } else if (anagramQuery.mode === 'change-one') {
        const ok =
          guessLetters.length === sourceLetters.length &&
          guessLetters !== sourceLetters &&
          multisetOverlap(guessLetters, sourceLetters) === sourceLetters.length - 1;
        checks.push({ ok, label: ok ? 'Valid 1-letter change + anagram' : 'Must swap 1 letter from the source word and rearrange' });
      } else if (anagramQuery.mode === 'double-one') {
        let extraChar = null;
        if (guessLetters.length === sourceLetters.length + 1 && isSubMultiset(sourceLetters, guessLetters)) {
          const gc = letterCounts(guessLetters);
          const sc = letterCounts(sourceLetters);
          for (let i = 0; i < 26; i += 1) {
            if (gc[i] === sc[i] + 1) {
              extraChar = String.fromCharCode(65 + i);
              break;
            }
          }
        }
        const ok = Boolean(extraChar && sourceLetters.includes(extraChar));
        checks.push({ ok, label: ok ? 'Valid doubled letter + anagram' : 'Must double 1 existing source letter and rearrange' });
      }
    } else {
      // Generic structural checks from clue text.
      const clue = normalizeText(clueText).toLowerCase();
      if (/\bone letter\b/.test(clue) && /\b(change|swap|replace|alter|switch)\b/.test(clue) && sourceLetters && guessLetters.length === sourceLetters.length) {
        const diff = countLetterDiff(guessLetters, sourceLetters);
        if (diff !== null) checks.push({ ok: diff === 1, label: diff === 1 ? 'Exactly 1 letter changed' : `${diff} letters changed (needs 1)` });
      }
      if (sourceLetters && guessLetters === sourceLetters) {
        checks.push({ ok: false, label: 'Same as the source word' });
      }
      if (!checks.length && analysis.reason) {
        checks.push({ ok: null, label: `Clue implies ${analysis.reason}` });
      }
    }
  }

  if (!checks.length) checks.push({ ok: null, label: 'No mechanical checks available for this clue type' });
  const hasFail = checks.some((c) => c.ok === false);
  const hasPass = checks.some((c) => c.ok === true);
  return { guess, checks, ok: hasFail ? false : hasPass ? true : null };
}

export function buildShareText(record, stats) {
  const num = record?.num != null ? `#${record.num}` : 'puzzle';
  const route = `${record?.fromWord ?? '?'} → ${record?.toWord ?? '?'}`;
  const elapsed = record?.completedAt && record?.startedAt ? formatDuration(record.completedAt - record.startedAt) : null;
  const hints = Number(record?.hintClicks ?? 0);
  const parts = [`Raddle ${num} ${route}`];
  if (elapsed) parts.push(`⏱ ${elapsed}`);
  parts.push(hints === 0 ? '🟩 no hints' : `💡 ${hints} hint${hints === 1 ? '' : 's'}`);
  if (Number.isFinite(stats?.streak) && stats.streak > 0) parts.push(`🔥 ${stats.streak}-day streak`);
  parts.push('https://raddle.quest/');
  return parts.join(' · ');
}

export function archiveStatusForDate(date, puzzles) {
  const record = Object.values(puzzles ?? {}).find((p) => isRecord(p) && p.date === date);
  if (!record) return { status: 'unplayed', record: null };
  if (record.completed || record.manuallyCompleted) return { status: 'completed', record };
  return { status: 'in-progress', record };
}

export function pickRandomUnplayed(archiveThemes, puzzles, themeSlug = null) {
  const candidates = [];
  for (const theme of archiveThemes ?? []) {
    if (themeSlug && theme.slug !== themeSlug) continue;
    for (const puzzle of theme?.puzzles ?? []) {
      if (!puzzle?.date) continue;
      const status = archiveStatusForDate(puzzle.date, puzzles).status;
      if (status === 'unplayed') candidates.push({ ...puzzle, themeName: theme.name });
    }
  }
  if (!candidates.length) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function buildNudges({ clues, targetLength, targetLabel, revealedKey }) {
  const entries = Object.entries(clues ?? {}).filter(([, c]) => isRecord(c) && c.pinned !== true);
  const total = entries.length;
  const fits = [];
  const notFits = [];
  const unknown = [];
  for (const [key, clue] of entries) {
    const v = analyzeClueFit(clue.text, clue.currentWord, targetLength, key);
    if (v.fits === true) fits.push({ key, clue, reason: v.reason });
    else if (v.fits === false) notFits.push({ key, clue });
    else unknown.push({ key, clue });
  }
  const categories = [...new Set(fits.map(({ clue }) => explainClue(clue.text)?.label).filter(Boolean))];
  const nudges = [];
  nudges.push({
    level: 1,
    text: total === 0 ? 'No pending clues.' : `${fits.length} clue${fits.length === 1 ? '' : 's'} could fit ${targetLabel ?? 'this rung'} (${notFits.length} ruled out by mechanics, ${unknown.length} unclear).`
  });
  if (categories.length) {
    nudges.push({ level: 2, text: `Matching transformation types: ${categories.join(', ')}.` });
  } else if (fits.length) {
    nudges.push({ level: 2, text: `The ${fits.length} fitting clue${fits.length === 1 ? '' : 's'} don't match a named pattern — read them closely.` });
  }
  if (revealedKey) {
    nudges.push({ level: 3, text: 'The site hint already revealed the right clue (highlighted in the list).' });
  } else if (fits.length === 1) {
    if (unknown.length > 0) {
      nudges.push({
        level: 3,
        text: `Only 1 wordplay clue matches by length: "${fits[0].clue.text}" (${unknown.length} phrase/blank clue${unknown.length === 1 ? '' : 's'} could still be right).`
      });
    } else {
      nudges.push({ level: 3, text: `Only one clue mechanically fits: "${fits[0].clue.text}".` });
    }
  } else if (fits.length > 1) {
    nudges.push({ level: 3, text: `Top candidates: ${fits.slice(0, 3).map((f) => `"${f.clue.text.slice(0, 60)}${f.clue.text.length > 60 ? '…' : ''}"`).join(' | ')}` });
  } else {
    nudges.push({ level: 3, text: 'No clue is a clear mechanical fit — this may be a wordplay/sound/rhyme clue. Check the unclear ones.' });
  }
  return nudges;
}
