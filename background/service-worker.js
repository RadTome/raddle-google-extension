import {
  REMINDER_ALARM,
  RADDLE_ORIGIN,
  getStreakStatus,
  nextReminderTime,
  pickRaddleTab
} from '../shared/helpers.js';
import { getStore, updateStore } from '../shared/store.js';

async function configurePanel() {
  try {
    // We open the panel ourselves so we can prepare the right tab first.
    await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: false });
  } catch (error) {
    console.warn('[Raddle Companion] side panel behavior unavailable', error);
  }
}

let tabCreationPending = false;

/** Focus an existing raddle.quest tab, or create one, then open the side panel. */
async function focusOrCreateRaddleTab(windowId) {
  if (tabCreationPending) return;

  try {
    const tabs = await chrome.tabs.query({ url: `${RADDLE_ORIGIN}/*` });
    // Keep the panel and its puzzle in the same window.
    const target = pickRaddleTab(
      tabs.filter((tab) => tab.windowId === windowId),
      windowId
    );

    if (target) {
      await chrome.windows.update(target.windowId, { focused: true });
      await chrome.tabs.update(target.id, { active: true });
      return;
    }

    tabCreationPending = true;
    await chrome.tabs.create({ url: RADDLE_ORIGIN, windowId });
  } finally {
    tabCreationPending = false;
  }
}

chrome.action.onClicked.addListener((tab) => {
  // Open immediately while the user gesture is still active, then prepare the tab.
  void chrome.sidePanel?.open?.({ windowId: tab.windowId });
  void focusOrCreateRaddleTab(tab.windowId);
});

// Chrome 141+ also lets us react when the panel is opened from Chrome's own UI.
if (chrome.sidePanel?.onOpened) {
  chrome.sidePanel.onOpened.addListener((info) => {
    void focusOrCreateRaddleTab(info.windowId);
  });
}

async function applyReminder(settings) {
  try {
    await chrome.alarms.clear(REMINDER_ALARM);
  } catch (_) {
    // Ignore.
  }
  if (!settings?.reminderEnabled) return;

  await chrome.alarms.create(REMINDER_ALARM, {
    when: nextReminderTime(settings.reminderTime),
    periodInMinutes: 1440
  });
}

async function setReminder(enabled, time) {
  await updateStore((data) => {
    data.settings.reminderEnabled = Boolean(enabled);
    if (time) data.settings.reminderTime = time;
  });
  const settings = (await getStore()).settings;
  await applyReminder(settings);
}

async function recordHintClick(key) {
  if (!key) return;
  await updateStore((data) => {
    if (data.settings.trackHints === false) return;
    const record = data.puzzles[key] ?? (data.puzzles[key] = {});
    record.hintClicks = (record.hintClicks ?? 0) + 1;
    record.updatedAt = Date.now();
  });
}

void configurePanel();

chrome.runtime.onInstalled.addListener(async () => {
  await configurePanel();
  await getStore(); // ensures default settings exist
  const settings = (await getStore()).settings;
  await applyReminder(settings);
});

chrome.runtime.onStartup.addListener(async () => {
  await configurePanel();
  const settings = (await getStore()).settings;
  await applyReminder(settings);
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'RADDLE_SET_REMINDER') {
    void setReminder(message.enabled, message.time);
    return false;
  }
  if (message?.type === 'RADDLE_HINT_CLICK') {
    void recordHintClick(message.key);
    return false;
  }
  return false;
});

async function sendDailyNotification() {
  const data = await getStore();
  const settings = data.settings ?? {};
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
  void sendDailyNotification();
});

chrome.notifications.onClicked.addListener((notificationId) => {
  if (notificationId !== 'raddle-daily-reminder') return;
  void chrome.tabs.create({ url: RADDLE_ORIGIN });
});
