// Responds to background with whether a URL likely belongs to this tab
// Optional: keep a small set of seen media URLs if you also instrument page-level fetch/XHR/Hls
const seenMedia = new Set();

console.log("Content script is running");
console.log("Content script is running on:", window.location.href);

if (document.readyState === "loading") {
  console.log("Document is loading", document.readyState);
  document.addEventListener("DOMContentLoaded", isYoutubePage);
} else {
  console.log("Document is loaded", document.readyState);
  //   initEmailSearch();
}

function isYoutubePage() {
  if (window.location.href.includes("youtube.com")) {
    console.log("Youtube page detected.");
    initYouTubeCaptureButtons(); // initial call for already-loaded videos
    // searchInterval = setInterval(addCaptureButtons, 500); // Check every 500ms
  } else {
    console.log("Not a Youtube page.");
  }
}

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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.command === 'probeMediaUrl') {
    const { url, initiator } = message;
    let match = false;
    if (url && seenMedia.has(url)) match = true;
    if (!match && initiator) match = pageOrIframeMatchesInitiator(initiator);
    sendResponse({ match });
  }
  // ✅ Part 2 — YouTube Capture Button Injection
  if (message.action === 'youtube') {
    console.log("🎬 Injecting YouTube capture buttons...");
    initYouTubeCaptureButtons();
    sendResponse({ status: "injection started" });
  }
  // return true only if planning async sendResponse
});

// ✅ Track processed video cards to prevent duplicate buttons
const processedCards = new WeakSet();

function initYouTubeCaptureButtons() {
  console.log("🚀 Initializing YouTube Capture Button system...");
  addCaptureButtons(); // For initial load
  observeYouTubeDOM(); // Keep watching for dynamically loaded videos
}

async function addCaptureButtons() {
  // console.log("🔍 Scanning for YouTube video cards to add Capture buttons...");
  const cards = document.querySelectorAll(
    ".yt-lockup-view-model , div#dismissible.ytd-video-renderer , ytm-shorts-lockup-view-model , #dismissible.ytd-grid-video-renderer , div#playlist-items.ytd-playlist-panel-video-renderer"
  );

  // console.log(`Found ${cards.length} video cards.`);

  cards.forEach(card => {
    if (processedCards.has(card)) return; // already injected

    const link = card.querySelector("a[href^='/watch'], a[href^='/shorts']");
    if (!link) return;

    const btn = document.createElement("button");
    btn.textContent = "Capture";
    btn.className = "yt-capture-btn";
    btn.style.cssText = `
      position: absolute;
      bottom: 6px;
      right: 6px;
      padding: 2px 6px;
      background: #ff0000;
      color: white;
      border: none;
      border-radius: 3px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      z-index: 10;
    `;

    card.style.position = "relative";
    card.appendChild(btn);
    processedCards.add(card); // ✅ mark as done

    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      e.preventDefault();

      const rawUrl = "https://www.youtube.com" + link.getAttribute("href");

      // --- CLEAN URL ---
      // Remove everything after "&"
      let trimmedUrl = rawUrl.split("&")[0];

      // Add "/" at the end
      let videoUrl = trimmedUrl.endsWith("/") ? trimmedUrl : trimmedUrl + "/";
      console.log("🎥 Capture clicked:", videoUrl);

      // --- Store the original button state for resetting ---
      const originalText = btn.textContent;
      const originalBackground = btn.style.background;

      try {

        const response = await chrome.runtime.sendMessage(
          { type: "SAVE_JOB", url: videoUrl, platform: "youtube" }
        )
        console.log("Response from background:", response);

        if (response?.status === "exists") {
          alert("This URL is already saved.");
        } else if (response?.status === "limit") {
          alert("You’ve reached the limit of saved URLs for this platform.");
        } else if (response?.status === "ok") {
          // Stay green permanently - URL is saved
          btn.textContent = "Saved!";
          btn.style.background = "#28a745";
          return; // don't reset
        } else {
          // throw new Error("Unknown response");
          console.error("❌ Error saving job:");
          btn.textContent = "Error!";
          btn.style.background = "#dc3545";
        }

        // Reset button after 1 second (only for non-ok responses)
        setTimeout(() => {
          btn.textContent = originalText;
          btn.style.background = originalBackground;
        }, 1000);

      } catch (error) {
        console.error("Error saving URL to local storage:", error);

        // --- Error Feedback ---
        btn.textContent = "Error!";
        btn.style.background = "#dc3545"; // Darker red / Error red

        // Reset button after 1 seconds
        setTimeout(() => {
          btn.textContent = originalText;
          btn.style.background = originalBackground;
        }, 1000);
      }
    });
  });
}



// 👀 Observe YouTube DOM changes
function observeYouTubeDOM() {
  let timeoutId = null;

  const observer = new MutationObserver(() => {
    // debounce — wait a bit before re-checking
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => {
      addCaptureButtons();
    }, 500);
  });

  const startObserve = () => {
    if (!document.body) return false;
    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
    return true;
  };

  if (!startObserve()) {
    document.addEventListener('DOMContentLoaded', () => {
      startObserve();
    }, { once: true });
  }

  console.log("🔍 YouTube MutationObserver started");
}


// // 1. Get the current list from storage
// const result = await chrome.storage.local.get([storageKey]);

// // 2. Initialize an empty array if it doesn't exist
// let urls = result[storageKey] || [];

// // --- New Check 1: Check for Duplicates ---
// if (urls.some(item => item.url === videoUrl)) {
//   alert("This URL is already saved.");
//   return;
// }

// // --- New Check 2: Check if the list is full ---
// if (urls.length >= maxUrls) {
//     alert("You have reached the maximum limit of saved URLs");
//     return; // Stop execution
// }

// // --- If all checks pass, add the URL ---
// // 4. Add the new URL to the end of the list with status
// urls.push({ url: videoUrl, status: "pending" });

// // 5. Save the updated list back to storage
// await chrome.storage.local.set({ [storageKey]: urls });

// console.log("✅ URL saved. Current list:", urls);

// // --- Success Feedback ---
// btn.textContent = "Saved!";
// btn.style.background = "#28a745"; // Green

//   type: "SAVE_JOB",
//   url: videoUrl,
//   platform,
// });

// ==========================================
// MSE Recorder - Content Bridge (ISOLATED)
// ==========================================
if (!window.__MSE_CONTENT_BRIDGE__) {
  window.__MSE_CONTENT_BRIDGE__ = true;

  let msgId = 0;

  function sendToHook(type, payload = {}) {
    return new Promise((resolve) => {
      const id = ++msgId;
      const handler = (e) => {
        if (e.data && e.data.type === '__MSE_RESULT__' && e.data.id === id) {
          window.removeEventListener('message', handler);
          resolve(e.data.result);
        }
      };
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
