'use strict';
// Identify the owner tab without granting the extension general access to tabs,
// and toggle the Vela sidebar on any http(s) site from the toolbar button or Alt+G.

function isRestrictedUrl(url) {
  if (!url) return true;
  return /^(chrome|browser|edge|opera|vivaldi|about|chrome-extension|devtools|view-source):/i.test(url);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (
    message?.type === 'owner' &&
    sender.id === chrome.runtime.id &&
    sender.frameId > 0 &&
    sender.tab &&
    sender.url?.split('#')[0] === chrome.runtime.getURL('panel.html')
  ) {
    reply(sender.tab.id);
  }
});

chrome.action.onClicked.addListener(async tab => {
  if (!tab?.id || isRestrictedUrl(tab.url)) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'vela-toggle' }, { frameId: 0 });
  } catch {
    // Content script isn't loaded on this page yet (non-search site like fab.com).
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['ui.js', 'search.js'],
      });
      await chrome.tabs.sendMessage(tab.id, { type: 'vela-toggle' }, { frameId: 0 });
    } catch {
      // Restricted page or navigation interrupted; ignore silently.
    }
  }
});
