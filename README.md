# Raddle Companion

A Chrome (Manifest V3) extension that helps you play [raddle.quest](https://raddle.quest/) without giving away answers.

## What it does

- **Today panel** — automatically detects the open puzzle (number, date, theme, start → end word, rung lengths, active rung, and the visible clue bank).
- **Compact status & ladder map** — puzzle metadata, rung counter, compact clickable ladder map, running timer, hint count, in-progress/complete state, and quick **Copy puzzle link** / **Copy share result** buttons.
- **Victory celebration** — when the site marks a puzzle complete, the side panel plays a full-panel celebration with a photorealistic fireworks backdrop, 3D trophy graphic, live `<canvas>` fireworks & confetti cannons, quest stats, and one-click **Copy share result**. Dismiss with the button or Escape; toggle it off in Settings.
- **Quest theme** — a colorful adventure-style UI with a violet/gold header, gem markers, themed tab icons (`⚔ 📜 🏆 ⚙`), and gold/emerald/violet accents. Works in both light and dark mode.
- **Theme sync** — the side panel follows raddle.quest's light/dark UI toggle automatically; when no puzzle tab is available it falls back to your OS preference.
- **Clue bank scratchpad & Focus mode** — each clue has a colored button that cycles `Mark → Maybe → Crossed out → Used`, plus **Focus mode** (hide non-fits and rank likely fits first), **Hide crossed out**, and **Only unmarked** filters. Unsolved marks reset automatically when you advance to the next rung; when a rung is solved, its clue moves below the pending clues in solve order and is pinned as `USED` with the answer shown. Pending clues stay in the site's original order. Marking `USED` by hand is a normal, reversible mark — only clues the extension detects as solved are pinned. Clues are keyed by their text with the highlighted word replaced by `^`, so used clues stay matched even as the site rewrites anchors.
- **Rung scratchpad & candidate checker** — optional per-rung candidate word, notes, and timing tucked behind a **Notes** button in the puzzle card. It follows the active rung until you pin another one, and checks your guess against visible clue mechanics and the offline word list.
- **Local stats & 84-day activity calendar** — completed puzzles, consecutive-day streak, average solve time, hint-free solves, saved notes/marks, and an 84-day local streak heatmap.
- **Hint counter** — counts presses of the site's lightbulb "Show hint" button (optional, local only).
- **Daily reminder** — opt-in Chrome notification at a time you choose, with a deep link to raddle.quest.
- **Clue explainer** — adds a plain-English note and a harmless example for common phrasings like `/d/ sound`, `change one letter`, `anagram`, `drop outside letters`, and `insert a letter`. Toggleable in the Clue bank header; examples never use puzzle answers.
- **Smarter length & mechanics filter** — flags clues as `NOT THIS ONE` when the wording can't produce the selected rung's length (including multi-word targets like `(3 3)`), requires missing named letters, uses an out-of-bounds ordinal, asks for a middle letter on an even-length word, or has an unambiguous `a`/`an` mismatch; flags `COULD BE IT` when the length matches. Uses only clue text and lengths — never answers. Toggleable in the Clue bank header. The site's first hint blanks the green word in every wrong clue; the panel keeps the last known word so these flags (and your marks) survive a hint.
- **Letter previews & offline anagram finder** — toggleable **Preview letters** line for deterministic transformations (drops, shifts, reversals, anagram pools), plus an on-demand **Show anagrams** button on matching anagram clues backed by a bundled offline public-domain ENABLE1 word list (`public/data/words.txt`).
- **Collapsible helpers** — **Stuck? Gentle nudges** (3-tier structural hints), **Word tools (offline)** (word check & pattern search), and **Raddle reference** sit collapsed below the Clue bank so clues stay above the fold.
- **Hint highlight** — when the site's lightbulb hint reveals which clue is correct, the companion marks it `HINT: THIS ONE` and highlights its row. Mirrors the site's own fade, without disclosing any answer data.
- **Streak saver** — when enabled, the reminder warns you if you have an active streak and today's puzzle isn't solved yet, or confirms the streak is secure once you've solved it. A day counts only when its puzzle is completed (or marked complete).
- **Archive explorer** — searchable, metadata-only view of past puzzles using the site's public theme manifest (theme, date, start → end words) with local completion badges, Unplayed / In progress / Completed filters, and a **Random unplayed** launcher. No answer data is fetched or shown.
- **Export / import** — all data lives in `chrome.storage.local`; back it up or move it as JSON.

It deliberately **never reads the site's answer YAML**, never auto-solves, and sends nothing anywhere.

## Install (unpacked)

1. Open `chrome://extensions/`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder.
4. Click the Raddle Companion toolbar icon. The extension focuses an existing `raddle.quest` tab (in the current window when possible) or opens a new one, then opens the side panel. On Chrome 141+, opening the panel from Chrome's own side-panel menu does the same thing.

If the puzzle tab was already open before you installed or reloaded the extension, the panel injects its read-only observer automatically — no page refresh needed.

Requires Chrome 116+ (`chrome.sidePanel.open` / `setPanelBehavior`).

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Notes, clue marks, stats, settings |
| `alarms` + `notifications` | Optional daily reminder |
| `sidePanel` | Persistent companion UI |
| `tabs` | Find the active raddle.quest tab and ask its content script for state |
| `scripting` | Inject the read-only content script into a tab that was already open |
| `https://raddle.quest/*` | Inject the read-only content script and fetch public theme metadata |

## Development

No build step or dependencies. The code is plain ES modules and classic content scripts.

```sh
npm test        # dependency-free unit and regression tests via node:test
npm run check   # syntax-check every source file and verify manifest/package versions agree
npm run icons   # regenerate PNG icons (Python stdlib only)
```

After editing, reload the extension at `chrome://extensions/`, then reload the raddle.quest tab.

### Structure

```text
manifest.json
background/service-worker.js   reminder alarm, hint counting, panel behavior
content/parser.js              read-only DOM -> puzzle state
content/index.js               MutationObserver + message bridge
public/data/words.txt           offline ENABLE1 word list (anagrams & word tools)
shared/anagrams.js             pure offline anagram index & pattern search
shared/helpers.js              pure helpers (dates, stats, clue checks, formatting)
shared/store.js                chrome.storage.local wrapper
sidepanel/                     side panel UI
tests/                         helper, parser, store and background tests
scripts/generate-icons.py
```

### Selector maintenance

The parser depends on raddle.quest's current DOM hooks: `#game-area`, `#ladder-step-N`, `.raddle-rung-current-answer`, `.raddle-clue-question`, `input[type="text"]` (length from its placeholder or, for the active rung, the `(N)` badge), and the `Show hint` button. Hint detection also reads the `opacity-50` class on wrong clue rows and the blanked green word. If the site changes its markup, update `content/parser.js` and add a fixture-based test.

## Privacy

Everything is stored locally in your Chrome profile. There is no account, analytics, telemetry, or remote code. The only network request the extension makes is to `https://raddle.quest/data/theme-manifest.json` for the archive explorer, and that response is cached locally for seven days.

Unofficial companion; not affiliated with The Mystery League.
