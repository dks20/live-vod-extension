// Content script (ISOLATED world).
// Responds to background "probeMediaUrl" requests and bridges MSE recording
// messages between the background service worker and hook.js (MAIN world).

console.log("Content script is running on:", window.location.href);

// Check if a request initiator matches this page's URL or any iframe src on the page.
// Used by the background's probeTab() to figure out which tab owns a media request.
function pageOrIframeMatchesInitiator(initiator) {
  try {
    if (typeof initiator === 'string' && initiator) {
      if (window.location.href.startsWith(initiator)) return true;
      const frames = document.getElementsByTagName('iframe');
      for (const f of frames) {
        if (f.src && f.src.startsWith(initiator)) return true;
      }
    }
  } catch (_) { /* ignore */ }
  return false;
}

// Background asks: "does this media URL belong to your tab?"
// We answer by checking if the request initiator matches our page or any iframe.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.command === 'probeMediaUrl') {
    const { initiator } = message;
    const match = initiator ? pageOrIframeMatchesInitiator(initiator) : false;
    sendResponse({ match });
  }
});

// ==========================================
// MSE Recorder - Content Bridge (ISOLATED)
// ==========================================
if (!window.__MSE_CONTENT_BRIDGE__) {
  window.__MSE_CONTENT_BRIDGE__ = true;

  let msgId = 0;

  // sendToHook posts a message to hook.js (MAIN world) and waits for a __MSE_RESULT__
  // reply. The timeout is critical: if hook.js never responds (page navigated, no video
  // playing, etc.) the listener is auto-removed so it can't leak forever. On timeout
  // we resolve(null) so callers fall back to their own defaults gracefully.
  function sendToHook(type, payload = {}, timeoutMs = 10000) {
    return new Promise((resolve) => {
      const id = ++msgId;
      let settled = false;
      const handler = (e) => {
        if (e.data && e.data.type === '__MSE_RESULT__' && e.data.id === id) {
          if (settled) return;
          settled = true;
          window.removeEventListener('message', handler);
          clearTimeout(timer);
          resolve(e.data.result);
        }
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('message', handler);
        resolve(null);
      }, timeoutMs);
      window.addEventListener('message', handler);
      window.postMessage({ type, id, payload }, '*');
    });
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'START_CAPTURE') {
      sendToHook('__MSE_START__', { durationSec: msg.durationSec }).then(r => sendResponse(r || { success: true }));
      return true;
    }
    if (msg.type === 'GET_STATS') {
      sendToHook('__MSE_STATS__').then(r => sendResponse(r || { segments: 0, size: 0, duration: 0 }));
      return true;
    }
    // STOP_CAPTURE is handled directly by bg.js via executeScript — no relay needed
  });

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data?.type !== '__MSE_PREVIEW_READY__') return;
    chrome.runtime.sendMessage({
      type: 'VIDEO_PREVIEW_READY',
      previewUrl: e.data.previewUrl,
      filename: e.data.filename
    }).catch(() => { });
  });

  console.log('[Content] MSE bridge ready');
}
