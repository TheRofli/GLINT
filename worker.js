'use strict';
// Identify the owner tab and keep the GLINT sidebar persistent across tabs (like Yandex Alice).

let panelOpen = false;
let stateLoaded = false;

function isRestrictedUrl(url) {
  if (!url) return true;
  return /^(chrome|browser|edge|opera|vivaldi|about|chrome-extension|devtools|view-source):/i.test(url);
}

async function getPanelOpen() {
  if (!stateLoaded) {
    try {
      const s = await chrome.storage.local.get('panelOpen');
      panelOpen = !!s.panelOpen;
    } catch {}
    stateLoaded = true;
  }
  return panelOpen;
}

async function setPanelOpen(open) {
  panelOpen = !!open;
  stateLoaded = true;
  try { await chrome.storage.local.set({ panelOpen }); } catch {}
}

async function ensureAndSend(tabId, url, message) {
  if (!tabId || isRestrictedUrl(url)) return;
  try {
    await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  } catch {
    if (!message.open) return; // Don't inject just to close a panel that isn't there.
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['ui.js', 'search.js'],
      });
      await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    } catch {
      // Restricted page or navigation interrupted; ignore silently.
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (
    message?.type === 'owner' &&
    sender.frameId > 0 &&
    sender.tab &&
    sender.url?.split('#')[0] === chrome.runtime.getURL('panel.html')
  ) {
    reply(sender.tab.id);
    return;
  }
  if (message?.type === 'glint-panel-state' && sender.tab) {
    setPanelOpen(!!message.open);
  }
});

chrome.action.onClicked.addListener(async tab => {
  if (!tab?.id || isRestrictedUrl(tab.url)) return;
  const nextOpen = !(await getPanelOpen());
  await setPanelOpen(nextOpen);
  await ensureAndSend(tab.id, tab.url, { type: 'glint-set-open', open: nextOpen });
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const open = await getPanelOpen();
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || isRestrictedUrl(tab.url)) return;
    await ensureAndSend(tab.id, tab.url, { type: 'glint-set-open', open });
  } catch {}
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete' || !tab?.active || isRestrictedUrl(tab.url)) return;
  if (await getPanelOpen()) {
    await ensureAndSend(tabId, tab.url, { type: 'glint-set-open', open: true });
  }
});
