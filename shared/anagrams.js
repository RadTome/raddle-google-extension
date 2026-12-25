// Pure offline anagram lookup helpers.
// Zero dependencies, no Chrome APIs, no DOM access.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const WORD_LINE_RE = /^[a-zA-Z]{2,15}$/;

/** Return the uppercase sorted-letter signature for a word (e.g. "name" -> "AEMN"). */
export function sortLetters(word) {
  return String(word ?? '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .split('')
    .sort()
    .join('');
}

/** Build a sorted-signature Map from a newline-separated word list. */
export function buildAnagramIndex(rawText) {
  const map = new Map();
  const seen = new Set();
  const lines = String(rawText ?? '').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!WORD_LINE_RE.test(trimmed)) continue;
    const upper = trimmed.toUpperCase();
    if (seen.has(upper)) continue;
    seen.add(upper);

    const sig = sortLetters(upper);
    let bucket = map.get(sig);
    if (!bucket) {
      bucket = [];
      map.set(sig, bucket);
    }
    bucket.push(upper);
  }

  return { map, size: seen.size };
}

function candidateSignatures(query) {
  const sigs = new Set();
  if (query.mode === 'exact') {
    if (query.pool) sigs.add(sortLetters(query.pool));
    return sigs;
  }

  const base = String(query.base ?? '').toUpperCase();
  if (!base) return sigs;

  if (query.mode === 'drop-one') {
    for (let i = 0; i < base.length; i += 1) {
      sigs.add(sortLetters(base.slice(0, i) + base.slice(i + 1)));
    }
  } else if (query.mode === 'drop-two') {
    for (let i = 0; i < base.length; i += 1) {
      for (let j = i + 1; j < base.length; j += 1) {
        sigs.add(sortLetters(base.slice(0, i) + base.slice(i + 1, j) + base.slice(j + 1)));
      }
    }
  } else if (query.mode === 'add-one') {
    for (const ch of ALPHABET) {
      sigs.add(sortLetters(base + ch));
    }
  } else if (query.mode === 'change-one') {
    for (let i = 0; i < base.length; i += 1) {
      for (const ch of ALPHABET) {
        if (ch === base[i]) continue;
        sigs.add(sortLetters(base.slice(0, i) + ch + base.slice(i + 1)));
      }
    }
  } else if (query.mode === 'double-one') {
    const unique = new Set(base);
    for (const ch of unique) {
      sigs.add(sortLetters(base + ch));
    }
  }

  return sigs;
}

/** Find matching real English words for a query produced by describeAnagramQuery. */
export function findAnagrams(query, index, { targetLength = null, limit = 60 } = {}) {
  const label = query?.label ?? '';
  if (!query || !index?.map) {
    return { words: [], total: 0, label };
  }

  const sigs = candidateSignatures(query);
  const exclude = query.exclude ? String(query.exclude).toUpperCase() : null;
  const hasTargetLength = Number.isFinite(targetLength);
  const matches = new Set();

  for (const sig of sigs) {
    const bucket = index.map.get(sig);
    if (!bucket) continue;
    for (const word of bucket) {
      if (exclude && word === exclude) continue;
      if (hasTargetLength && word.length !== targetLength) continue;
      matches.add(word);
    }
  }

  const all = [...matches].sort();
  return {
    words: all.slice(0, limit),
    total: all.length,
    label
  };
}
