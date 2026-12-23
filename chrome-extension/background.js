const CONTEXT_MENU_ID = "unihelp-ask-gemini-box";

function ensureContextMenu() {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_ID,
        title: "UniHelp: Ask Gemini to Answer This Box",
        contexts: ["editable"],
      });
    });
  } catch (err) {
    console.warn("[UniHelp] Context menu setup notice:", err);
  }
}

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.warn("[UniHelp] SidePanel behavior notice:", err));

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
  ensureContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  ensureContextMenu();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab || !tab.id) return;

  const tabId = tab.id;
  const frameId = typeof info.frameId === "number" ? info.frameId : 0;

  // Open side panel immediately while user gesture is active
  try {
    await chrome.sidePanel.open({ tabId });
  } catch (err) {
    console.warn("[UniHelp] Could not open sidePanel directly:", err);
  }

  // Ask the clicked frame for metadata about the right-clicked editable element
  try {
    let results = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: () => {
        if (window.__unihelpContentApi && typeof window.__unihelpContentApi.getLastContextTextbox === "function") {
          return window.__unihelpContentApi.getLastContextTextbox();
        }
        return null;
      },
    });

    if (!results || !results[0] || !results[0].result) {
      // Inject content.js if tab was open before extension install/reload
      await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        files: ["content.js"],
      });
      results = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frameId] },
        func: () => {
          if (window.__unihelpContentApi && typeof window.__unihelpContentApi.getLastContextTextbox === "function") {
            return window.__unihelpContentApi.getLastContextTextbox();
          }
          return null;
        },
      });
    }

    const boxMeta = results?.[0]?.result;
    if (!boxMeta) return;

    const pendingPayload = {
      ...boxMeta,
      tabId,
      frameId,
      timestamp: Date.now(),
    };

    // Store in storage.local so Side Panel picks it up even if it just opened
    await chrome.storage.local.set({ pendingGeminiBox: pendingPayload });

    // Also notify an already-open Side Panel immediately
    chrome.runtime.sendMessage({ type: "PENDING_GEMINI_BOX", payload: pendingPayload }).catch(() => {});
  } catch (err) {
    console.warn("[UniHelp] Failed to capture right-clicked textbox:", err);
  }
});

// Relay wizard step change notices from content scripts to side panel
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message && message.type === "WIZARD_STEP_CHANGED") {
    chrome.runtime
      .sendMessage({
        type: "SIDEPANEL_WIZARD_STEP_CHANGED",
        tabId: sender?.tab?.id || null,
        url: message.url || "",
        fieldCount: message.fieldCount || 0,
      })
      .catch(() => {});
  }
});
