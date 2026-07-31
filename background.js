// background_test.js — Service Worker Entry Point
// ─────────────────────────────────────────────────────────────────────────────
// This file owns:
//   1. Shared in-memory state (tabIdToLatest, automation flags)
//   2. Chrome event listener wiring (webRequest, tabs.*)
//   3. Tab-URL tracking helpers (getExt, setLatestMediaUrlForTab, probeTab, etc.)
//   4. collectMediaInfo + notifySidePanelOfTabChange
//
// Everything else lives in focused modules under js/background/ or js/utils/.
// ─────────────────────────────────────────────────────────────────────────────

import { setupMessageRouter } from './js/background/messageRouter.js';
import { resetProcessingJobs } from './js/utils/storage.js';
import { SOCIAL_PLATFORMS } from './js/platforms.js';

// ── Shared State ──────────────────────────────────────────────────────────────
// tabId → { tabUrl, lastAny, m3u8, ts, flv, language, iframeSrc }
const tabIdToLatest = new Map();

let automationRunning = false;
let currentAutomationTabId = null;

// Accessor / mutator callbacks passed into modules to avoid circular imports
const isRunning = () => automationRunning;
const setRunning = (v) => { automationRunning = v; };
const setTabId = (id) => { currentAutomationTabId = id; };

// ── One-time Setup ────────────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .catch(err => console.error('Could not set side panel behavior:', err));
});

// Register the message router (handlers live in messageHandlers.js, router in messageRouter.js)
setupMessageRouter({ tabIdToLatest, isRunning, setRunning, setTabId });

// ── Crash recovery: reset orphaned "processing" jobs back to "pending" ─────────
// If the service worker was killed while a batch was being processed by the
// native host, the URLs remain marked "processing" in IDB and would never be
// retried. On every service worker startup, sweep all social stores and
// demote any such jobs back to "pending" so they reappear in the popup.
(async () => {
  for (const platform of SOCIAL_PLATFORMS) {
    try {
      const count = await resetProcessingJobs(platform);
      if (count > 0) console.log(`[Recovery] Reset ${count} orphaned job(s) for ${platform}`);
    } catch (err) {
      console.warn(`[Recovery] Failed for ${platform}:`, err.message);
    }
  }
})();

// ── Media URL Regex ───────────────────────────────────────────────────────────
const mediaRegex = /https?:\/\/.*(?:\.(m3u8|ts|flv|mp4)|[\/=](m3u8|ts|flv|mp4)(?:[\/&?]|$))/i;

// ── URL Extension Detect it detectes wheater stream source is m3u8, ts, flv, mp4 ────────────────────────────────────────────────────
function getExt(url) {
  try {
    const clean = url.toLowerCase().split('#')[0].split('?')[0];
    if (clean.includes('/m3u8/') || clean.endsWith('.m3u8')) return 'm3u8';
    if (clean.includes('/ts/') || clean.endsWith('.ts')) return 'ts';
    const file = clean.split('/').pop() || '';
    const parts = file.split('.');
    return parts.length > 1 ? parts.pop().toLowerCase() : '';
  } catch (_) { return ''; }
}

// ── Tab Media Tracker ─────────────────────────────────────────────────────────--
/**
 * Save the latest media URL for a tab and optionally refresh page-level metadata.
 *
 * @param {number} tabId - Target tab id we believe owns this media request.
 * @param {string} url - The media URL captured from webRequest.
 * @param {string} sourceType - Which listener found this URL (onBeforeRequest/onHeadersReceived).
 * @param {string} requestInitiator - Origin that triggered the request (if available).
 */
async function setLatestMediaUrlForTab(tabId, url, sourceType = 'onBeforeRequest', requestInitiator = '') {
  if (tabId < 0 || !url) return;

  // Extension type is used as a key in `current[ext]` below.
  // Keep this outside condition so it is always available.
  const ext = getExt(url);
  // console.log('Extension type:', ext);

  // onBeforeRequest is URL-driven, but if extension is available,
  // keep only known media extensions in this tracker.
  if (sourceType === "onBeforeRequest" && ext && !['m3u8', 'ts', 'flv', 'mp4'].includes(ext)) return;

  const cleanedUrl = url?.trim() || null; // preserve full URL including auth tokens
  if (!cleanedUrl) return;

  const current = tabIdToLatest.get(tabId) || {
    tabUrl: null, lastAny: null, m3u8: null, ts: null, flv: null, language: null, iframeSrc: null
  };

  // Preference rule: keep onBeforeRequest as primary source.
  // If tab already has media URL, don't let onHeadersReceived overwrite it.
  if (sourceType === "onHeadersReceived" && current.lastAny) return;

  current.lastAny = cleanedUrl;
  if (ext) current[ext] = cleanedUrl;
  if (ext === 'mp4' && !current.m3u8) current.m3u8 = cleanedUrl;
  // For header-identified media without visible extension, use m3u8 bucket as fallback.
  if (!ext && sourceType === "onHeadersReceived") current.m3u8 = cleanedUrl;
  tabIdToLatest.set(tabId, current);

  let tabUrl = null;
  try { const tab = await chrome.tabs.get(tabId); tabUrl = tab?.url || null; } catch (_) { }

  // If tab URL changed since last snapshot, refresh language/iframe metadata.
  if (tabUrl !== current.tabUrl) collectMediaInfo(tabId, requestInitiator).catch(() => { });
}

async function getActiveTab() {
  try { const tabs = await chrome.tabs.query({ active: true, currentWindow: true }); return tabs?.[0] || null; }
  catch { return null; }
}

/**
 * Resolve the most likely owner tab for a network request.
 * 1) Use details.tabId when available
 * 2) Probe active tab
 * 3) Probe all tabs in parallel
 * 4) Script-injection fallback on active tab using initiator
 */
async function resolveOwnerTabId(details, url, requestInitiator = '') {
  let tabId = details.tabId;
  if (tabId != null && tabId >= 0) return tabId;

  const active = await getActiveTab();
  if (active && await probeTab(active.id, url, requestInitiator)) return active.id;

  try {
    const tabs = await chrome.tabs.query({});
    const others = active ? tabs.filter(t => t.id !== active.id) : tabs;
    const matchedTabId = await Promise.any(
      others.map(t =>
        probeTab(t.id, url, requestInitiator).then(ok => ok ? t.id : Promise.reject())
      )
    );
    return matchedTabId;
  } catch (_) {
    // no-op: no tab matched via probe
  }

  if (active && requestInitiator && await sameSourceInPage(active.id, requestInitiator)) {
    return active.id;
  }

  return -1;
}

// Ask a tab's content script if the request likely belongs to that tab.
// The content script matches by seen URL and by initiator/page/iframe checks.
async function probeTab(tabId, url, requestInitiator) {
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { command: 'probeMediaUrl', url, initiator: requestInitiator });
    return !!(resp && resp.match);
  } catch (_) { return false; }
}

// Falls back to script injection when tabId is unknown
async function sameSourceInPage(tabId, requestInitiator) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (init) => {
        try {
          if (typeof init !== 'string' || !init) return false;
          if (window.location.href.startsWith(init)) return true;
          for (const f of document.getElementsByTagName('iframe')) {
            if (f.src && f.src.startsWith(init)) return true;
          }
        } catch (_) { }
        return false;
      },
      args: [requestInitiator]
    });
    return !!result?.result;
  } catch (_) { return false; }
}


// Content-type-based capture path.
// Useful when URL doesn't visibly end with .m3u8/.ts but response headers reveal media.
chrome.webRequest.onHeadersReceived.addListener((details) => {
  (async () => {

    const url = details.url || '';
    if (mediaRegex.test(url)) return; // already captured by onBeforeRequest path

    // Header-based fallback path: use content-type, not URL extension.
    const ct = details.responseHeaders
      ?.find(h => h.name.toLowerCase() === 'content-type')?.value || '';


    if (!(ct.includes('video/') || ct.includes('application/vnd.apple.mpegurl') || ct.includes('application/x-mpegurl'))) {
      return;
    }

    // console.log('onHeadersReceived for URL:', url);
    const requestInitiator = details.initiator || '';
    const tabId = await resolveOwnerTabId(details, url, requestInitiator);

    if (tabId >= 0) {
      setLatestMediaUrlForTab(tabId, url, 'onHeadersReceived', requestInitiator);
    }
  })();
}, { urls: ['<all_urls>'] }, ['responseHeaders']);



// ── Network Interceptor ───────────────────────────────────────────────────────
// ✅ FIX #2: Outer listener is synchronous (MV3 requirement).
//    Async work runs in a fire-and-forget IIFE so awaits are never dropped.
chrome.webRequest.onBeforeRequest.addListener((details) => {
  
    (async () => {
      // Primary path: URL-based match (preferred over onHeadersReceived).
      const url = details.url || '';
      if (!mediaRegex.test(url)) return;
      // console.log('onBeforeRequest for URL:', url);

      const requestInitiator = details.initiator || '';
      const tabId = await resolveOwnerTabId(details, url, requestInitiator);

      if (tabId >= 0) {
        setLatestMediaUrlForTab(tabId, url, 'onBeforeRequest', requestInitiator);
      }
    })();
}, { urls: ['<all_urls>'] });

// ── Tab Lifecycle Listeners ───────────────────────────────────────────────────
chrome.tabs.onRemoved.addListener(async (tabId) => {
  tabIdToLatest.delete(tabId);
  if (automationRunning && tabId === currentAutomationTabId) {
    console.warn('User closed the automation tab. Stopping automation.');
    automationRunning = false;
    currentAutomationTabId = null;
    // Notify side panel so URL list refreshes after forced stop
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => [null]);
    if (activeTab) await notifySidePanelOfTabChange(activeTab.id).catch(() => { });
  }
});

// detects when user switches tabs or when a new tab is opened and activated
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  // Safety: stop automation if user manually switches tabs
  if (automationRunning && currentAutomationTabId !== null && activeInfo.tabId !== currentAutomationTabId) {
    console.warn('User switched tabs. Stopping automation.');
    automationRunning = false;
    currentAutomationTabId = null;
    // Notify side panel so URL list refreshes after forced stop
    await notifySidePanelOfTabChange(activeInfo.tabId).catch(() => { });
    return;
  }

  // Skip UI updates while automation is running — no point refreshing
  // the side panel for each tab the automation opens/closes
  if (automationRunning) return;

  // console.log(`Tab activated: ${activeInfo.tabId}`);
  await notifySidePanelOfTabChange(activeInfo.tabId);
});

// detects page page load or url change within the same tab
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Skip UI updates while automation is running
  if (automationRunning) return;

  if (changeInfo.status === 'complete' && tab.active) {
    // console.log(`Tab updated: ${tabId}`);
    // tabIdToLatest.delete(tabId); // Don't clear on update — keep existing media URL until we see a new one. Otherwise side panel loses context during page navigations.
    await notifySidePanelOfTabChange(tabId);
  }
});

// ── Media Info Scraper ────────────────────────────────────────────────────────────────────────────────────────────────
async function collectMediaInfo(tabId, initiator) {
  let tabUrl = null;
  try { const tab = await chrome.tabs.get(tabId); tabUrl = tab?.url || null; } catch (_) { }

  let language = null, iframeSrc = null;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (init) => {
        const langTag = document.documentElement?.lang || navigator.language || null;
        let humanLang = null;
        try {
          if (langTag && typeof Intl?.DisplayNames === 'function') {
            humanLang = new Intl.DisplayNames(['en'], { type: 'language' }).of(langTag) || null;
          }
        } catch (_) { }

        let matched = null;
        try {
          if (init && typeof init === 'string') {
            for (const f of document.getElementsByTagName('iframe')) {
              if (f.src && f.src.startsWith(init)) { matched = new URL(f.src).href; break; }
            }
          }
        } catch (_) { }

        if (!matched) {
          try {
            const urls = [...document.querySelectorAll('iframe')]
              .map(f => { let s = f.getAttribute('src') || ''; if (s.startsWith('//')) s = location.protocol + s; try { return new URL(s, location.href).href; } catch { return null; } })
              .filter(s => s && /^https?:/i.test(s));

            const blacklist = /chatango|ads|advert|recaptcha|youtube|vimeo|facebook|doubleclick|googletag/i;
            const keyword = /embed|stream|player|watch|court|channel|video/i;
            matched = urls.filter(u => !blacklist.test(u) && keyword.test(u))[0] || urls[0] || null;
          } catch (_) { }
        }

        return { language: humanLang || langTag, matched };
      },
      args: [initiator || '']
    });
    language = res?.result?.language || null;
    iframeSrc = res?.result?.matched || null;
  } catch (_) { }

  const current = tabIdToLatest.get(tabId) || {
    tabUrl: null, lastAny: null, m3u8: null, ts: null, flv: null, language: null, iframeSrc: null
  };
  if (tabUrl) current.tabUrl = tabUrl;
  if (language) current.language = language;
  if (iframeSrc) current.iframeSrc = iframeSrc;
  tabIdToLatest.set(tabId, current);
}

// ── Side Panel Notifier ───────────────────────────────────────────────────────
async function notifySidePanelOfTabChange(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    await chrome.runtime.sendMessage({ type: 'TAB_CHANGED', tabId, url: tab.url });
    // console.log(`Notified side panel of tab change: ${tabId}`);
  } catch (error) {
    console.log('Side panel not active or error:', error.message);
  }
}
