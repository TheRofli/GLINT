'use strict';
// Identify the owner tab without granting the extension general access to tabs.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type==='owner' && sender.id===chrome.runtime.id &&
      sender.frameId>0 && sender.tab && sender.url?.split('#')[0]===chrome.runtime.getURL('panel.html'))
    reply(sender.tab.id);
});
