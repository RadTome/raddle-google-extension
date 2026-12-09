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

/** Parse the answer length shown in placeholders such as "◼️◼️◼️◼️ (4)". */
export function parseRungLength(placeholder) {
  const match = String(placeholder ?? '').match(/\((\d+)\)/);
  return match ? Number(match[1]) : null;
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
  nine: 9
};

function parseLetterCount(token) {
  if (!token) return null;
  const normalized = token.toLowerCase();
  if (normalized in LETTER_COUNT_WORDS) return LETTER_COUNT_WORDS[normalized];
  const num = Number(normalized);
  return Number.isInteger(num) && num >= 2 ? num : null;
}

const MULTI_LETTER_ADD_RE =
  /\b(?:add|insert|append|prepend|put)\s+(?:the\s+)?(two|three|four|five|six|seven|eight|nine|[2-9])\s+(?:(?:more|extra|new|other|additional)\s+)?letters\b/;

const MULTI_LETTER_DROP_RE =
  /\b(?:drop|remove|delete|lose)\s+(?:(?:the|its)\s+)?(?:(?:first|last|middle|final|initial|leading|trailing|outer|inner|extra|other|starting|ending)\s+)?(two|three|four|five|six|seven|eight|nine|[2-9])\s+(?:(?:first|last|middle|final|initial|leading|trailing|outer|inner|extra|other|starting|ending)\s+)?letters\b/;

const PAIR_LETTER_DROP_RE =
  /\b(?:drop|remove|delete|lose)\s+(?:(?:the|its)\s+)?first\s+and\s+last\s+letters?\b/;

const SINGLE_LETTER_ADD_RE =
  /\b(add|insert|append|prepend|put)\b[^.]{0,30}\bletter\b|\b(add|insert|append|prepend|put)\s+(?:(?:an?|the)\s+)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:to|in|into|inside|onto|at|on|before|after|behind|and\s+(?!an?\s|the\s|another\s|['"“‘]?[a-z]['"”’]?\s+(?:to|in|into|inside|onto|at|on|before|after|behind)\b))(?:\b|$)|[,.]|$)/;

const SINGLE_LETTER_DROP_RE =
  /\b(drop|remove|delete|lose)\b[^.]{0,30}\bletter\b|\b(drop|remove|delete|lose)\s+(?:(?:an?|the)\s+(?:(?:first|last|second|third|middle|final|extra|other)\s+)?)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:from|in|of|off|out|on|at|before|after|and\s+(?!an?\s|the\s|another\s|['"“‘]?[a-z]['"”’]?\s+(?:from|in|of|off|out)\b))(?:\b|$)|[,.]|$)/;

const REPEAT_LETTER_RE =
  /\b(double|triple)\b[^.]{0,30}\bletter\b|\b(double|triple)\s+(?:(?:a|the)\s+(?:(?:first|last|middle)\s+)?)?(?:['"“‘]([a-z])['"”’]|([a-z]))(?=\s+(?:in|of|on|at|and\b)|[,.]|$)/;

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

  const hasAdd = /\b(add|insert|append|prepend|put)\b/.test(clueForMatch);
  const hasDrop = /\b(drop|remove|delete|lose)\b/.test(clueForMatch);
  const hasRepeat = /\b(double|triple)\b/.test(clueForMatch);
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
  } else if ((multiAddMatch = clueForMatch.match(MULTI_LETTER_ADD_RE))) {
    delta = parseLetterCount(multiAddMatch[1]);
  } else if (SINGLE_LETTER_ADD_RE.test(clueForMatch)) {
    delta = 1;
  } else if (REPEAT_LETTER_RE.test(clueForMatch)) {
    delta = /\btriple\b/.test(clueForMatch) ? 2 : 1;
  } else if (PAIR_LETTER_DROP_RE.test(clueForMatch)) {
    delta = -2;
  } else if ((multiDropMatch = clueForMatch.match(MULTI_LETTER_DROP_RE))) {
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
    ...(typeof entry.note === 'string' ? { note: entry.note.slice(0, 5000) } : {})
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
