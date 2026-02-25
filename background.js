// background.tracker.js - Minimal per-tab latest media URL tracker (m3u8/ts/flv)
// Tracks only the latest URL per type for each tab and resolves tabId == -1 via initiator probing

// ✅ Clean URL helper — only removes query part if present
import { cleanUrl } from "./js/utils/ui.js";
import { openDB, addJob, jobExists, getAllJobs, getNextPendingJobs, deleteJob, updateJob } from "./js/utils/storage.js";

// import {initYouTubeCaptureButtons} from "./content.js";
// tabId -> {
//   tabUrl: string|null,
//   lastAny: string|null,
//   m3u8: string|null,
//   ts: string|null,
//   flv: string|null,
//   language: string|null,
//   iframeSrc: string|null
// }
// Backend server endpoint
const API_ENDPOINT = '172.168.1.64';
const tabIdToLatest = new Map();

// ✅ Configure Side Panel behavior on install
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error) => console.error("Could not set side panel behavior:", error));
});

let automationRunning = false;
let currentAutomationTabId = null; // 👈 Track the automation tab globally

// Case-insensitive regex for m3u8, ts, flv network requests
// Case-insensitive regex for m3u8, ts, flv network requests and common obfuscated paths
const mediaRegex = /https?:\/\/.*(?:\.(m3u8|ts|flv|mp4)|[\/=](m3u8|ts|flv|mp4)(?:[\/&?]|$))/i;

// ------------------------------------------------------------------
// This function determines the file extension from a URL.
// It prioritizes explicit extensions in the path (like /m3u8/)
// and falls back to standard file extensions.
// ------------------------------------------------------------------
function getExt(url) {
  try {
    // 1. Strip query string/hash FIRST
    const cleanUrl = url.toLowerCase().split('#')[0].split('?')[0];

    // 2. Check for explicit path tokens (e.g. .../m3u8/...) in the CLEAN path
    if (cleanUrl.includes('/m3u8/') || cleanUrl.endsWith('.m3u8')) return 'm3u8';
    if (cleanUrl.includes('/ts/') || cleanUrl.endsWith('.ts')) return 'ts';

    // 3. Fallback: Standard file extension check
    // (This is now redundant but keeps the logic safe)
    const file = cleanUrl.split('/').pop() || '';
    const parts = file.split('.');
    return parts.length > 1 ? parts.pop().toLowerCase() : '';
  } catch (_) {
    return '';
  }
}

// ------------------------------------------------------------------
// Updates the latest media URL (m3u8/ts/flv) for a specific tab.
// If the new URL is different from the stored one, it also scrapes
// additional info (language, iframe) from the page.
// ------------------------------------------------------------------
async function setLatestMediaUrlForTab(tabId, url, initiator = '') {
  if (tabId < 0 || !url) return;
  const ext = getExt(url);
  if (!['m3u8', 'ts', 'flv', 'mp4'].includes(ext)) return;

  // const cleaned = cleanUrl(url);
  const cleaned = url?.trim() || null;  // ✅ Preserve full URL with query parameters (auth tokens, session IDs, etc.)
  if (!cleaned) return;

  const current = tabIdToLatest.get(tabId) || {
    tabUrl: null, lastAny: null, m3u8: null, ts: null, flv: null, language: null, iframeSrc: null
  };
  current.lastAny = cleaned;
  current[ext] = cleaned;
  tabIdToLatest.set(tabId, current);

  let tabUrl = null;
  try {
    const tab = await chrome.tabs.get(tabId);
    tabUrl = tab?.url || null;
  } catch (_) { }

  if (tabUrl != current.tabUrl) {
    collectMediaInfo(tabId, initiator).catch(() => { });
  }
}

async function getActiveTab() {
  try { const tabs = await chrome.tabs.query({ active: true, currentWindow: true }); return tabs?.[0] || null; }
  catch { return null; }
}

// ------------------------------------------------------------------
// helper function: Sends a message to a tab to check if it "knows"
// about the media URL or initiator.
// Returns true if the tab confirms the match.
// ------------------------------------------------------------------
async function probeTab(tabId, url, initiator) {
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { command: 'probeMediaUrl', url, initiator });
    return !!(resp && resp.match);
  } catch (_) {
    return false;
  }
}

// ------------------------------------------------------------------
// helper function: Injects a script to check if the page or any iframes
// match the initiator URL. Used when tabId is missing.
// ------------------------------------------------------------------
async function sameSourceInPage(tabId, initiator) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (init) => {
        let isSame = false;
        try {
          if (typeof init === 'string' && init) {
            isSame = window.location.href.startsWith(init);
            if (!isSame) {
              const frames = document.getElementsByTagName('iframe');
              for (const f of frames) {
                if (f.src && f.src.startsWith(init)) { isSame = true; break; }
              }
            }
          }
        } catch (_) { /* ignore */ }
        return isSame;
      },
      args: [initiator]
    });
    return !!result?.result;
  } catch (_) {
    return false;
  }
}

// ==================================================================
// 📡 NETWORK INTERCEPTOR
// Listens for ALL network requests. If a request matches our mediaRegex,
// we try to figure out which Tab initiated it and save the URL.
// ==================================================================
chrome.webRequest.onBeforeRequest.addListener(async (details) => {
  const url = details.url || '';
  if (!mediaRegex.test(url)) return;

  let tabId = details.tabId;
  // console.log("Request:", { tabId, url });

  if (tabId == null || tabId < 0) {
    const initiator = details.initiator || '';
    const active = await getActiveTab();

    if (active) {
      const activeMatch = await probeTab(active.id, url, initiator);
      if (activeMatch) tabId = active.id;
    }

    if (tabId == null || tabId < 0) {
      try {
        const tabs = await chrome.tabs.query({});
        for (const t of tabs) {
          const ok = await probeTab(t.id, url, initiator);
          if (ok) { tabId = t.id; break; }
        }
      } catch (_) { /* ignore */ }
    }

    if ((tabId == null || tabId < 0) && active && initiator) {
      const same = await sameSourceInPage(active.id, initiator);
      if (same) tabId = active.id;
    }
  }

  if (tabId != null && tabId >= 0) setLatestMediaUrlForTab(tabId, url, details.initiator || '');
}, { urls: ["<all_urls>"] });

chrome.tabs.onRemoved.addListener((tabId) => {
  tabIdToLatest.delete(tabId);

  // Stop automation if the automation tab is closed
  if (automationRunning && tabId === currentAutomationTabId) {
    console.warn("🛑 User closed the automation tab. Stopping automation.");
    automationRunning = false;
    currentAutomationTabId = null;
  }
});

// ------------------- MESSAGE HANDLER (POPUP <-> BACKGROUND) ----------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Listen for the specific message from your popup script
  if (message.action === "getCurrentStream" && message.tabId) {
    const tabId = message.tabId;
    // const data = latestMedia[tabId] || null;
    // const { tabId } = message;
    const data = tabIdToLatest.get(tabId) || {};
    console.log(`Popup requested data for its tab (${tabId}):`, data.lastAny, tabIdToLatest);
    sendResponse({
      tabUrl: data.tabUrl ?? null,
      lastAny: data.lastAny ?? null,
      m3u8: data.m3u8 ?? null,
      ts: data.ts ?? null,
      flv: data.flv ?? null,
      language: data.language ?? null,
      iframeSrc: data.iframeSrc ?? null
    });

    //=============================================================================================================    

  } else if (message.type === "RESOLVE_IP") {
    const hostname = new URL(message.url).hostname;

    async function fastIPv4(host) {
      const response = await fetch(`https://dns.google/resolve?name=${host}&type=A`);
      const data = await response.json();
      const record = data.Answer?.find(a => a.type === 1);
      return record ? record.data : null;
    }

    async function recursiveIPv4(host) {
      async function resolve(hostname) {
        const res = await fetch(`https://dns.google/resolve?name=${hostname}&type=A`);
        const data = await res.json();

        if (!data.Answer) return null;

        for (const ans of data.Answer) {
          if (ans.type === 1) return ans.data;      // A record
          if (ans.type === 5) return resolve(ans.data.replace(/\.$/, "")); // CNAME
        }
        return null;
      }
      return await resolve(host);
    }

    (async () => {
      // 1️⃣ Try FAST first
      const fast = await fastIPv4(hostname);

      if (fast) {
        console.log("⚡ FAST IPv4:", fast);
        sendResponse({ ip: fast, method: "FAST" });
        return;
      }

      // 2️⃣ Fallback to recursive
      const rec = await recursiveIPv4(hostname);
      console.log("🔍 RECURSIVE IPv4:", rec);
      sendResponse({ ip: rec, method: "RECURSIVE" });
    })();

    return true;
  }

  //=============================================================================================================    

  // --- MSE RECORDER BACKGROUND LOGIC START ---
  else if (message.type === 'SET_TARGET_TAB') {
    // Popup sets the target tab on open
    // In our case we will use message.tabId directly instead of a global
    // But since the original extension used global currentTargetTabId, we will add it to the background script
    if (typeof self.__mseCurrentTargetTabId === 'undefined') {
      self.__mseCurrentTargetTabId = null;
    }
    self.__mseCurrentTargetTabId = message.tabId;

    // Scripts are injected by manifest so no need to injectScripts here
    sendResponse({ success: true });
    return true;
  }

  else if (message.type === 'GET_TARGET_TAB') {
    sendResponse({ tabId: self.__mseCurrentTargetTabId || null });
    return true;
  }

  else if (message.type === 'GET_STATS') {
    const tabId = self.__mseCurrentTargetTabId;
    if (!tabId) { sendResponse({ segments: 0, size: 0, duration: 0, recording: false }); return true; }

    // sendToAllFrames utility rewritten for inside the listener
    (async () => {
      let frames = [];
      try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }
      const results = await Promise.all(
        frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'GET_STATS' }, { frameId: f.frameId }).catch(() => null))
      );
      const filtered = results.filter(Boolean);
      const best = filtered.reduce((a, b) => (b?.size || 0) > (a?.size || 0) ? b : a,
        { segments: 0, size: 0, duration: 0, recording: false });
      sendResponse(best);
    })();
    return true;
  }

  else if (message.type === 'START_CAPTURE') {
    const tabId = self.__mseCurrentTargetTabId;
    if (!tabId) { sendResponse({ error: 'No tab selected' }); return true; }

    (async () => {
      let frames = [];
      try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }
      const results = await Promise.all(
        frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'START_CAPTURE' }, { frameId: f.frameId }).catch(() => null))
      );
      const filtered = results.filter(Boolean);
      const best = filtered.find(r => r?.success) || filtered[0] || { error: 'No response from any frame' };
      sendResponse(best);
    })();
    return true;
  }

  else if (message.type === 'STOP_CAPTURE') {
    const tabId = self.__mseCurrentTargetTabId;
    if (!tabId) { sendResponse({ error: 'No tab set' }); return true; }

    chrome.scripting.executeScript({
      target: { tabId: tabId, allFrames: true },
      world: 'MAIN',
      func: async () => {
        if (typeof window.__MSE_TRIGGER_DOWNLOAD__ !== 'function') return null;
        return await window.__MSE_TRIGGER_DOWNLOAD__();
      }
    }).then(results => {
      const best = results?.find(r => r?.result?.success);
      sendResponse(best?.result || { error: 'No active recorder. Is video playing?' });
    }).catch(e => sendResponse({ error: e.message }));
    return true;
  }
  // --- MSE RECORDER BACKGROUND LOGIC END ---

  //=============================================================================================================    

  else if (message.type === "SAVE_JOB") {
    console.log("💾 Saving job in background:", message);
    // const reply = handleSaveJob(message).then(sendResponse);
    handleSaveJob(message)
      .then((reply) => {
        console.log("Reply from handleSaveJob:", reply);
        sendResponse(reply);
      })
      .catch((err) => {
        console.error("Error in handleSaveJob:", err);
        sendResponse({ status: "error", error: err.message });
      });
    return true; // ✅ Keep channel open for async response

    //=============================================================================================================     

  } else if (message.action === "openAndCapture" && message.platform) {
    // const urls = message.urls || [];
    // const formData = message.formData || {};
    const originalTabId = message.originalTabId || sender?.tab?.id;
    const platform = message.platform;

    (async () => {
      if (!automationRunning) {
        await runBatchAutomation(message.platform);
      } else {
        console.log("⚙️ Already running, ignoring duplicate trigger.");
      }
    })();
    return true; // also async
  }
});

// ---------- SAVE JOB HANDLER ----------
// ------------------------------------------------------------------
// Saves a new job (URL to process) into IndexedDB.
// Prevents duplicates and respects the 100-job limit.
// ------------------------------------------------------------------
async function handleSaveJob({ url, platform }) {
  try {
    console.log(`⚙️ Handling save job for platform: ${platform}, url: ${url}`);

    const db = await openDB();
    const storeName = `${platform}_jobs`;
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const allJobs = await new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    if (allJobs.length >= 100) {
      console.warn("⚠️ Job limit reached for", platform);
      return { status: "limit" };
    }

    const exists = await jobExists(url, platform);
    if (exists) {
      console.log("🚫 Job already exists:", url);
      return { status: "exists" };
    }

    await addJob(url, platform);
    console.log("✅ Job saved successfully");
    return { status: "ok" };

  } catch (err) {
    console.error("💥 Error saving job:", err);
    return { status: "error", error: err.message };
  }
}

// const WEBHOOK_URL = "https://webhook.site/d31711bc-879a-4056-9e3c-e6142115f170";
const WEBHOOK_URL = `https://${API_ENDPOINT}/api/SaveScreenshot/post-urls`;

// MAIN LOOP — Run until all jobs finished or stopped
// ==================================================================
// 🤖 BATCH AUTOMATION LOOP
// This is the core engine. It:
// 1. Fetches pending jobs from DB
// 2. Processes them one by one (opens tab -> screenshots -> closes)
// 3. Uploads results to the server
// ==================================================================
async function runBatchAutomation(platform = "youtube") {
  if (automationRunning) {
    console.warn("⚠️ Automation already running");
    return;
  }

  automationRunning = true;
  console.log("🚀 Starting continuous batch automation for", platform);

  // ⭐ Store the original active tab
  let startingTab = await chrome.tabs.query({ active: true, currentWindow: true });
  startingTab = startingTab[0]?.id;
  console.log("🚀 Starting continuous batch automation for", platform, startingTab);

  try {
    while (automationRunning) {
      const jobs = await getNextPendingJobs(platform, 5);
      if (!jobs.length) {
        console.log("✅ All URLs processed. No pending jobs left.");
        break;
      }

      console.log(`📦 Processing new batch of ${jobs.length} jobs...`, jobs);
      // await Promise.all(jobs.map(j => updateJob(j.url, platform, { status: "capturing" })));

      // 🖼 Capture screenshots
      const batchScreenshots = [];
      const screenshotSuccessUrls = [];
      for (const job of jobs) {
        if (!automationRunning) {
          break;
        }
        try {
          const blob = await captureMidFrameScreenshot(job.url, platform);

          if (!blob) {
            throw new Error("Screenshot was null"); // This forces it to jump to your catch block
          }
          console.log("✅ Capture succeeded for:-----------------", job.urlId);
          batchScreenshots.push({ urlId: job.urlId, blob });
          screenshotSuccessUrls.push(job.url);
          // await updateJob(job.url, platform, { status: "captured" });
        } catch (err) {
          console.error("❌ Capture failed for:", job.url, err);
          await updateJob(job.url, platform, { status: "failed", error: "failed while capturinng Screenshot" });
        }
      }

      // ⭐ Go back to the original tab
      if (startingTab) {
        try {
          await chrome.tabs.update(startingTab, { active: true });
        } catch (e) {
          console.warn("Could not return to starting tab:", e);
        }
      }

      console.log("📤 Uploading batch of", batchScreenshots.length, "screenshots...", batchScreenshots);

      // ⬆️ Upload the batch (with 3 retries)
      const uploaded = await uploadBatch(batchScreenshots, platform);

      if (uploaded) {
        console.log("✅ Uploaded batch successfully.");
        for (const url of screenshotSuccessUrls) {
          await deleteJob(url, platform);
        }
      } else {
        console.warn("⚠️ Batch upload failed. Retrying...");
        let retries = 0;
        let success = false;

        while (retries < 3 && !success) {
          retries++;
          console.log(`🔁 Retry attempt ${retries}`);
          const retrySuccess = await uploadBatch(batchScreenshots, platform);
          if (retrySuccess) {
            success = true;
            for (const url of screenshotSuccessUrls) await deleteJob(url, platform);
            console.log("✅ Batch uploaded on retry.");
          }
        }

        if (!success) {
          console.error("❌ All retries failed. Keeping jobs as 'failed'.");
          for (const url of screenshotSuccessUrls) await updateJob(url, platform, { status: "failed", error: "failed while Uploading Screenshot" });
        }
      }
    }
  } catch (err) {
    console.error("💥 Fatal error in automation:", err);
  } finally {
    automationRunning = false;
    console.log("🏁 Automation finished or stopped.");
  }
}

// ------------------------------------------------------------------
// Opens a new tab with the video URL, waits for load, and captures an image.
// Logic handles YouTube and generic platforms (IG/FB) differently.
// ------------------------------------------------------------------
async function captureMidFrameScreenshot(sourceUrl, platform) {

  // Open a new tab for the target video URL
  const tab = await chrome.tabs.create({ url: sourceUrl, active: true });
  const tabId = tab.id;
  currentAutomationTabId = tabId; // 👈 Track the automation tab

  // Wait for the page to finish loading
  await waitForTabLoad(tabId, platform);

  // --------------------------
  // 🎬 YOUTUBE MID-FRAME
  // --------------------------
  if (platform === "youtube") {
    console.log("🎬 Capturing mid-frame screenshot for YouTube video:", sourceUrl);

    try {
      // Inject script into the tab to position the video at the mid-frame
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: async () => {
          const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
          let video;

          // Try to find the main YouTube video element
          for (let i = 0; i < 20; i++) {
            video = document.querySelector("video.html5-main-video");
            if (video && video.readyState >= 2 && video.duration) break;
            await wait(350);
          }

          if (!video) throw new Error("No video element found");

          // Prepare the video
          video.muted = true;
          video.currentTime = video.duration / 2;   // Go to mid-point

          // Wait for seek and capture the frame
          await new Promise((resolve) => {
            video.onseeked = async () => {
              video.play();
              await wait(200);
              video.pause();
              resolve();
            };
          });
        },
      });

      // Capture the visible area of the tab as a screenshot
      const screenshot = await chrome.tabs.captureVisibleTab();

      // Add overlay text (URL + timestamp)
      const overlayBlob = await embedTextOnImage(screenshot, sourceUrl);

      // Return the final image blob
      return overlayBlob;

    } catch (error) {
      console.error("❌ Failed to capture mid-frame screenshot:", error);
      return null;
    } finally {
      // Close the tab once done (success or failure)
      if (currentAutomationTabId === tabId) currentAutomationTabId = null; // 👈 Clear tracking before closing
      await chrome.tabs.remove(tabId);
    }
  }

  // --------------------------
  // 🎬 INSTAGRAM / FACEBOOK
  // --------------------------
  if (platform === "facebook" || platform === "instagram") {
    console.log("🎬 Capturing mid-frame screenshot for Facebook/Instagram video:", sourceUrl);
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: async () => {
          const delay = (ms) => new Promise(res => setTimeout(res, ms));

          function domReady() {
            return new Promise(resolve => {
              if (document.readyState === "complete" || document.readyState === "interactive") {
                resolve();
              } else {
                document.addEventListener("DOMContentLoaded", resolve, { once: true });
              }
            });
          }

          function checkDead() {
            return (
              document.body.innerText.includes("unavailable") ||
              document.body.innerText.includes("isn't available")
            );
          }

          await domReady();
          await delay(500);

          if (checkDead()) return "Dead";

          // Optional video mute
          const video = document.querySelector("video");
          if (video) video.muted = true;

          await delay(300);

          return "Ready";
        }
      });

      // Screenshot
      const screenshot = await chrome.tabs.captureVisibleTab();
      return await embedTextOnImage(screenshot, sourceUrl);

    } catch (err) {
      console.error("❌ IG/FB mid-frame capture failed:", err);
      return null;

    } finally {
      if (currentAutomationTabId === tabId) currentAutomationTabId = null; // 👈 Clear tracking before closing
      await chrome.tabs.remove(tabId);
    }
  }
  console.warn("⚠️ Unknown platform:", platform);
  return null;
}

// -------------------------------------------------------------
// ⬆️ Upload Batch to Backend
// -------------------------------------------------------------
// -------------------------------------------------------------
// ⬆️ Upload Batch to Backend
// Takes an array of screenshots (Blobs) and sends them via POST
// -------------------------------------------------------------
async function uploadBatch(batchScreenshots, platform) {
  try {
    const form = new FormData();
    batchScreenshots.forEach((item, index) => {
      const screenshotFile = new File([item.blob], "screenshot.png", { type: "image/jpeg" });
      form.append(`urls[${index}].url_Id`, item.urlId);
      form.append(`urls[${index}].screenshot`, screenshotFile);
    });
    form.append("platform", platform);

    for (const [key, value] of form.entries()) {
      console.log(key, value instanceof Blob ? `[Blob ${value.type}, ${value.size} bytes]` : value);
    }
    console.log("🛰 Uploading batch of", batchScreenshots.length, "screenshots...", form);

    const res = await fetch(`https://${API_ENDPOINT}/api/SaveScreenshot/post-urls`,
      { method: "POST", body: form });
    console.log("🛰 Upload response:", res.status);
    const response = await res.json();
    console.log("🛰 Upload response data:", response);
    if (!res.ok) {
      const errorText = await res.text();
      console.error("❌ Upload failed with status", res.status, ":", errorText);
    }
    return res.ok;
  } catch (err) {
    console.error("❌ Upload batch failed:", err);
    return false;
  }
}

// -------------------------------------------------------------
// 🧱 Utilities
// -------------------------------------------------------------
// ------------------------------------------------------------------
// Custom "Wait for Load" Function.
// We can't trust standard tab loading 100%, so this adds timeouts
// and extra checks to prevent getting stuck forever.
// ------------------------------------------------------------------
function waitForTabLoad(tabId, platform) {
  return new Promise(async (resolve) => {
    console.log(`⏳ Waiting for tab ${tabId} to load...`);

    // 1️⃣ Check if tab is ALREADY loaded
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab && tab.status === "complete") {
        console.log(`✅ Tab ${tabId} was already loaded.`);
        if (platform === "youtube") setTimeout(resolve, 500);
        else resolve();
        return;
      }
    } catch (err) {
      console.warn("⚠️ Could not check tab status:", err);
    }

    // 2️⃣ Setup Listener
    const listener = (updatedTabId, info) => {
      if (updatedTabId === tabId && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        console.log(`✅ Tab ${tabId} finished loading (listener).`);
        if (platform === "youtube") setTimeout(resolve, 500);
        else resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);

    // 3️⃣ Safety Timeout (10 seconds)
    setTimeout(() => {
      if (chrome.tabs.onUpdated.hasListener(listener)) {
        chrome.tabs.onUpdated.removeListener(listener);
        console.warn(`⚠️ Tab ${tabId} load TIMED OUT after 10s. Proceeding anyway...`);
        resolve(); // Force proceed
      }
    }, 10000);
  });
}

function dataURLToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)[1];
  const binary = atob(base64);
  const len = binary.length;
  const buf = new ArrayBuffer(len);
  const view = new Uint8Array(buf);
  for (let i = 0; i < len; i++) {
    view[i] = binary.charCodeAt(i);
  }
  return new Blob([buf], { type: mime });
}


// ------------------------------------------------------------------
// Adds text overlay (URL + Timestamp) to an image blob.
// Uses an OffscreenCanvas to draw text on top of the screenshot.
// ------------------------------------------------------------------
async function embedTextOnImage(imageDataUrl, url) {
  try {
    const blob = dataURLToBlob(imageDataUrl);
    const bitmap = await createImageBitmap(blob);

    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);

    // 🕒 Timestamp
    const timestamp = new Date().toUTCString() + " (UTC)";

    // 🧾 Overlay text (multi-line like in addTextOverlay)
    const overlayText = [
      `Source URL: ${url || ""}`,
      `Captured: ${timestamp}`
    ].filter(Boolean).join("\n");

    // 🎨 Text styling — same as your working function
    ctx.font = "16px Arial";
    ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
    ctx.textBaseline = "top";

    // Split into lines
    const lines = overlayText.split("\n");
    const padding = 8;
    const lineHeight = 20;
    const boxWidth = Math.max(...lines.map(line => ctx.measureText(line).width)) + padding * 2;
    const boxHeight = lines.length * lineHeight + padding * 2;

    // 📦 Draw background box (top-left)
    ctx.fillRect(10, 10, boxWidth, boxHeight);

    // 🖋️ Draw text (white color)
    ctx.fillStyle = "white";
    lines.forEach((line, index) => {
      ctx.fillText(line, 10 + padding, 10 + padding + index * lineHeight);
    });

    // ✅ Return Blob (you can use this directly for upload)
    return await canvas.convertToBlob({ type: "image/jpeg", quality: 0.6 });

  } catch (ex) {
    console.error("Overlay failed:", ex);
    throw ex;
  }
}


// ------------------- Collect language + iframe info -------------------
// ----------------------------------------------------------------------
// Scrapes additional metadata from the page:
// 1. Page Language (e.g., "en-US")
// 2. Iframe Source (if the video is inside an iframe)
// ------------------------------------------------------------------
async function collectMediaInfo(tabId, initiator) {
  // 1) Tab URL
  let tabUrl = null;
  try {
    const tab = await chrome.tabs.get(tabId);
    tabUrl = tab?.url || null;
  } catch (_) { }

  // 2) Page language (human name or full tag) + matching iframe src (if any)
  let language = null;
  let iframeSrc = null;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (init) => {
        const langTag = document.documentElement?.lang || navigator.language || null;

        // Try to get a human-readable language name if supported
        let humanLang = null;
        try {
          if (langTag && typeof Intl?.DisplayNames === 'function') {
            const dn = new Intl.DisplayNames(['en'], { type: 'language' });
            humanLang = dn.of(langTag) || null;
          }
        } catch (_) { }

        let matched = null;
        try {
          if (init && typeof init === 'string') {
            const frames = document.getElementsByTagName('iframe');
            for (const f of frames) {
              if (f.src && f.src.startsWith(init)) { matched = new URL(f.src).href; break; }
            }
          }
        } catch (_) { }

        // Fallback: if no match via initiator, collect iframe URLs and pick one sensible candidate
        if (!matched) {
          try {
            const iframeUrls = new Set();
            // collect iframes
            document.querySelectorAll('iframe').forEach((iframe) => {
              let src = iframe.getAttribute('src');
              if (!src) return;
              // normalize protocol-relative URLs
              if (src.startsWith('//')) src = (location.protocol === 'http:' ? 'http:' : 'https:') + src;
              if (!/^https?:/i.test(src)) return;
              try { src = new URL(src, location.href).href; } catch (_) { return; }
              iframeUrls.add(src);
            });

            const allIframeUrls = [...iframeUrls];
            console.log("allIframeUrls", allIframeUrls);
            if (allIframeUrls.length === 1) {
              matched = allIframeUrls[0];
            } else if (allIframeUrls.length > 1) {
              const blacklist = /chatango|ads|advert|recaptcha|youtube|vimeo|facebook|doubleclick|googletag/i;
              const keyword = /embed|stream|player|watch|court|channel|video/i;
              const filtered = allIframeUrls.filter((url) => !blacklist.test(url) && keyword.test(url));
              matched = (filtered[0] || allIframeUrls[0]) || null;
            }
          } catch (_) { /* ignore */ }
        }

        // Prefer full human-readable language; else full tag
        return { language: humanLang || langTag, matched };
      },
      args: [initiator || '']
    });
    language = res?.result?.language || null;
    iframeSrc = res?.result?.matched || null;
  } catch (_) { }

  // 3) Merge into map
  const current = tabIdToLatest.get(tabId) || {
    tabUrl: null, lastAny: null, m3u8: null, ts: null, flv: null, language: null, iframeSrc: null, otherSourceUrl: null
  };
  if (tabUrl) current.tabUrl = tabUrl;
  if (language) current.language = language;
  if (iframeSrc) current.iframeSrc = iframeSrc;
  tabIdToLatest.set(tabId, current);
}


// ============ SIDE PANEL TAB CHANGE DETECTION ============
/**
 * Notify the side panel that the active tab has changed
 */
async function notifySidePanelOfTabChange(tabId) {
  try {
    // Get tab information
    const tab = await chrome.tabs.get(tabId);

    // Send message to side panel
    await chrome.runtime.sendMessage({
      type: 'TAB_CHANGED',
      tabId: tabId,
      url: tab.url
    });

    console.log(`📢 Notified side panel of tab change: ${tabId}`);
  } catch (error) {
    // Side panel might not be open, which is fine
    console.log('Side panel not active or error:', error.message);
  }
}

// ------------------- ✅ YOUTUBE CAPTURE HANDLING + SIDE PANEL NOTIFICATION -------------------

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  // 1. Safety Mechanism: Stop automation if user switches tabs
  if (automationRunning && currentAutomationTabId !== null && activeInfo.tabId !== currentAutomationTabId) {
    console.warn("🛑 User switched tabs. Stopping automation.");
    automationRunning = false;
    currentAutomationTabId = null;
  }

  // 2. Notify Side Panel of Tab Change
  console.log(`🔄 Tab activated: ${activeInfo.tabId}`);
  await notifySidePanelOfTabChange(activeInfo.tabId);

  // 3. YouTube Content Script Injection
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (!tab.url || !tab.url.includes("youtube.com")) return;

    // Try sending message first (script might be injected by manifest)
    try {
      await chrome.tabs.sendMessage(tab.id, { action: "youtube" });
    } catch (err) {
      // If message fails, inject script
      console.log("⚠️ Content script not ready, injecting...", err.message);
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"]
      });
      // Retry sending message
      await chrome.tabs.sendMessage(tab.id, { action: "youtube" });
    }
  } catch (err) {
    console.error("⚠️ Error handling YouTube tab activation:", err);
  }
});


// ------------------- ✅ TAB URL UPDATE NOTIFICATION -------------------
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Only notify when page is complete and it's the active tab
  if (changeInfo.status === 'complete' && tab.active) {
    console.log(`🔄 Tab updated: ${tabId}`);
    await notifySidePanelOfTabChange(tabId);
  }
});

// chrome.tabs.onActivated.addListener(async (activeInfo) => {
//   try {
//     const tab = await chrome.tabs.get(activeInfo.tabId);
//     if (!tab.url || !tab.url.includes("youtube.com")) return;

//     // Inject content script
//     await chrome.scripting.executeScript({
//       target: { tabId: tab.id },
//       files: ["content.js"]
//     });

//     // Then send the message
//     chrome.tabs.sendMessage(tab.id, { action: "youtube" });
//   } catch (err) {
//     console.error("⚠️ Error sending message to YouTube tab:", err);
// });


// -------------------------------------------------------------
// 🛑 Safety Mechanisms: Stop automation on user intervention
// -------------------------------------------------------------






