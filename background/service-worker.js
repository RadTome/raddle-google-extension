import {
  REMINDER_ALARM,
  RADDLE_ORIGIN,
  UNSAFE_KEYS,
  getStreakStatus,
  isValidReminderTime,
  nextReminderTime,
  pickRaddleTab
} from '../shared/helpers.js';
import { getStore, updateStore } from '../shared/store.js';

function absorb(promise, label) {
  Promise.resolve(promise).catch((error) => console.warn(`[Raddle Companion] ${label}`, error));
}

async function configurePanel() {
  // If we cannot open the panel ourselves, keep Chrome's default action
  // behavior instead of disabling it.
  if (typeof chrome.sidePanel?.open !== 'function') return;
  try {
    // We open the panel ourselves so we can prepare the right tab first.
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  } catch (error) {
    console.warn('[Raddle Companion] side panel behavior unavailable', error);
  }
}

// One shared promise per window: action clicks and Chrome's panel menu can
// fire together or sequentially (sidePanel.onOpened fires after the panel
// document loads). Keying by window keeps window B from reusing window A's task.
const focusTasks = new Map();
const recentOpenedTabByWindow = new Map();

/** Focus an existing raddle.quest tab, or create one, then open the side panel. */
function focusOrCreateRaddleTab(windowId) {
  const taskKey = windowId ?? 'any';
  const pending = focusTasks.get(taskKey);
  if (pending) return pending;

  const task = (async () => {
    // Query the window's tabs unconditionally rather than filtering by URL:
    // a newly created tab still at url === "" (with pendingUrl set) is missed
    // by chrome.tabs.query({ url }), causing sidePanel.onOpened to open a 2nd tab.
    const query = windowId != null ? { windowId } : {};
    const tabs = await chrome.tabs.query(query);
    const windowTabs = windowId != null ? tabs.filter((tab) => tab.windowId === windowId) : tabs;
    let target = pickRaddleTab(windowTabs, windowId);

    if (!target && windowId != null) {
      const recent = recentOpenedTabByWindow.get(windowId);
      if (recent && Date.now() - recent.at < 5000) {
        target = windowTabs.find((tab) => tab.id === recent.tabId) ?? null;
      }
    }

    if (target) {
      if (target.windowId != null) {
        await chrome.windows.update(target.windowId, { focused: true });
      }
      if (!target.active && target.id != null) {
        await chrome.tabs.update(target.id, { active: true });
      }
      return;
    }

    const createProps = windowId != null ? { url: RADDLE_ORIGIN, windowId } : { url: RADDLE_ORIGIN };
    const created = await chrome.tabs.create(createProps);
    if (windowId != null && created?.id != null) {
      recentOpenedTabByWindow.set(windowId, { tabId: created.id, at: Date.now() });
    }
  })();

  focusTasks.set(taskKey, task);
  const clear = () => {
    if (focusTasks.get(taskKey) === task) focusTasks.delete(taskKey);
  };
  task.then(clear, clear);
  return task;
}

chrome.action.onClicked.addListener((tab) => {
  // Open immediately while the user gesture is still active, then prepare the tab.
  absorb(chrome.sidePanel?.open?.({ windowId: tab.windowId }), 'opening side panel failed');
  absorb(focusOrCreateRaddleTab(tab.windowId), 'preparing puzzle tab failed');
});

// Chrome 141+ also lets us react when the panel is opened from Chrome's own UI.
if (chrome.sidePanel?.onOpened) {
  chrome.sidePanel.onOpened.addListener((info) => {
    absorb(focusOrCreateRaddleTab(info.windowId), 'preparing puzzle tab failed');
  });
}

async function applyReminder(settings) {
  if (!settings?.reminderEnabled) {
    await chrome.alarms.clear(REMINDER_ALARM);
    return;
  }
  // Replacing an alarm with the same name does not need a clear/create gap;
  // a one-shot alarm is re-armed after each firing so local wall-clock time
  // (including DST changes) stays authoritative.
  await chrome.alarms.create(REMINDER_ALARM, {
    when: nextReminderTime(settings.reminderTime)
  });
}

async function setReminder(enabled, time) {
  const settings = await updateStore((data) => {
    data.settings.reminderEnabled = enabled;
    if (isValidReminderTime(time)) data.settings.reminderTime = time;
    return { ...data.settings };
  });
  await applyReminder(settings);
}

async function recordHintClick(key) {
  if (typeof key !== 'string' || !key || key.length > 200 || UNSAFE_KEYS.has(key)) return;
  await updateStore((data) => {
    if (data.settings.trackHints === false) return;
    const record = data.puzzles[key] ?? (data.puzzles[key] = {});
    record.hintClicks = (record.hintClicks ?? 0) + 1;
    record.updatedAt = Date.now();
  });
}

void configurePanel();

chrome.runtime.onInstalled.addListener(() => {
  absorb(
    (async () => {
      await configurePanel();
      const { settings } = await getStore(); // also ensures default settings exist
      await applyReminder(settings);
    })(),
    'install setup failed'
  );
});

chrome.runtime.onStartup.addListener(() => {
  absorb(
    (async () => {
      await configurePanel();
      const { settings } = await getStore();
      await applyReminder(settings);
    })(),
    'startup setup failed'
  );
});

chrome.runtime.onMessage.addListener((message, sender) => {
  // Messages are extension-internal; ignore anything else defensively.
  if (sender?.id !== chrome.runtime.id) return false;

  if (message?.type === 'RADDLE_SET_REMINDER') {
    if (typeof message.enabled !== 'boolean') return false;
    absorb(setReminder(message.enabled, message.time), 'reminder update failed');
    return false;
  }
  if (message?.type === 'RADDLE_HINT_CLICK') {
    absorb(recordHintClick(message.key), 'hint recording failed');
    return false;
  }
  return false;
});

async function sendDailyNotification() {
  const data = await getStore();
  const settings = data.settings ?? {};
  if (!settings.reminderEnabled) return;
  const { streak, playedToday } = getStreakStatus(data);

  let title = 'Today’s Raddle is waiting';
  let message = 'A fresh ladder, a shuffled clue bank, and 5 points for a clean solve.';

  if (settings.streakAlertsEnabled && streak > 0) {
    if (!playedToday) {
      title = `Your ${streak}-day Raddle streak is at risk`;
      message = 'Today’s puzzle isn’t solved yet — keep the streak alive.';
    } else {
      title = `${streak}-day streak secure`;
      message = 'You already solved today’s Raddle. Nice work.';
    }
  }

  await chrome.notifications.create('raddle-daily-reminder', {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon48.png'),
    title,
    message
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name !== REMINDER_ALARM) return;
  absorb(
    (async () => {
      try {
        await sendDailyNotification();
      } finally {
        // A failed notification must not stop tomorrow's reminder forever.
        // Step 60s ahead so an early-firing alarm never re-schedules the same minute.
        try {
          const { settings } = await getStore();
          if (settings.reminderEnabled) {
            await chrome.alarms.create(REMINDER_ALARM, {
              when: nextReminderTime(settings.reminderTime, new Date(Date.now() + 60_000))
            });
          }
        } catch (error) {
          console.warn('[Raddle Companion] re-arming the reminder failed', error);
        }
      }
    })(),
    'daily reminder failed'
  );
});

chrome.notifications.onClicked.addListener((notificationId) => {
  if (notificationId !== 'raddle-daily-reminder') return;
  absorb(focusOrCreateRaddleTab(null), 'opening puzzle tab failed');
});
