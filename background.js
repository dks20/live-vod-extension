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

import { cleanUrl } from './js/utils/ui.js';
import { setupMessageRouter } from './js/background/messageHandlers.js';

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

// Register the message router (all handler logic lives in messageHandlers.js)
setupMessageRouter({ tabIdToLatest, isRunning, setRunning, setTabId });

// ── Media URL Regex ───────────────────────────────────────────────────────────
const mediaRegex = /https?:\/\/.*(?:\.(m3u8|ts|flv|mp4)|[\/=](m3u8|ts|flv|mp4)(?:[\/&?]|$))/i;

// ── URL Extension Detector ────────────────────────────────────────────────────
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

// ── Tab Media Tracker ─────────────────────────────────────────────────────────
async function setLatestMediaUrlForTab(tabId, url, initiator = '') {
  if (tabId < 0 || !url) return;
  const ext = getExt(url);
  if (!['m3u8', 'ts', 'flv', 'mp4'].includes(ext)) return;

  const cleaned = url?.trim() || null; // preserve full URL including auth tokens
  if (!cleaned) return;

  const current = tabIdToLatest.get(tabId) || {
    tabUrl: null, lastAny: null, m3u8: null, ts: null, flv: null, language: null, iframeSrc: null
  };
  current.lastAny = cleaned;
  current[ext] = cleaned;
  tabIdToLatest.set(tabId, current);

  let tabUrl = null;
  try { const tab = await chrome.tabs.get(tabId); tabUrl = tab?.url || null; } catch (_) { }
  if (tabUrl !== current.tabUrl) collectMediaInfo(tabId, initiator).catch(() => { });
}

async function getActiveTab() {
  try { const tabs = await chrome.tabs.query({ active: true, currentWindow: true }); return tabs?.[0] || null; }
  catch { return null; }
}

// Sends a probe message to a tab to see if it matches the media URL/initiator
async function probeTab(tabId, url, initiator) {
  try {
    const resp = await chrome.tabs.sendMessage(tabId, { command: 'probeMediaUrl', url, initiator });
    return !!(resp && resp.match);
  } catch (_) { return false; }
}

// Falls back to script injection when tabId is unknown
async function sameSourceInPage(tabId, initiator) {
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
      args: [initiator]
    });
    return !!result?.result;
  } catch (_) { return false; }
}

// ── Network Interceptor ───────────────────────────────────────────────────────
// ✅ FIX #2: Outer listener is synchronous (MV3 requirement).
//    Async work runs in a fire-and-forget IIFE so awaits are never dropped.
chrome.webRequest.onBeforeRequest.addListener((details) => {
  (async () => {
    const url = details.url || '';
    if (!mediaRegex.test(url)) return;

    let tabId = details.tabId;

    if (tabId == null || tabId < 0) {
      const initiator = details.initiator || '';

      // Stage 1: active tab (covers 95%+ of cases instantly)
      const active = await getActiveTab();
      if (active && await probeTab(active.id, url, initiator)) tabId = active.id;

      // Stage 2 (FIX #1): race ALL remaining tabs in parallel
      if (tabId == null || tabId < 0) {
        try {
          const tabs = await chrome.tabs.query({});
          const others = active ? tabs.filter(t => t.id !== active.id) : tabs;
          tabId = await Promise.any(
            others.map(t =>
              probeTab(t.id, url, initiator).then(ok => ok ? t.id : Promise.reject())
            )
          );
        } catch (_) { /* AggregateError = no match, that's fine */ }
      }

      // Stage 3: script injection last resort
      if ((tabId == null || tabId < 0) && active && initiator) {
        if (await sameSourceInPage(active.id, initiator)) tabId = active.id;
      }
    }

    if (tabId != null && tabId >= 0) setLatestMediaUrlForTab(tabId, url, details.initiator || '');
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
    if (activeTab) await notifySidePanelOfTabChange(activeTab.id).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  // Safety: stop automation if user manually switches tabs
  if (automationRunning && currentAutomationTabId !== null && activeInfo.tabId !== currentAutomationTabId) {
    console.warn('User switched tabs. Stopping automation.');
    automationRunning = false;
    currentAutomationTabId = null;
    // Notify side panel so URL list refreshes after forced stop
    await notifySidePanelOfTabChange(activeInfo.tabId).catch(() => {});
    return;
  }

  // Skip UI updates while automation is running — no point refreshing
  // the side panel for each tab the automation opens/closes
  if (automationRunning) return;

  console.log(`Tab activated: ${activeInfo.tabId}`);
  await notifySidePanelOfTabChange(activeInfo.tabId);

  // YouTube content script injection
  try {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    if (!tab.url?.includes('youtube.com')) return;
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'youtube' });
    } catch {
      console.log('Content script not ready, injecting...');
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      await chrome.tabs.sendMessage(tab.id, { action: 'youtube' });
    }
  } catch (err) {
    console.error('Error handling YouTube tab activation:', err);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  // Skip UI updates while automation is running
  if (automationRunning) return;

  if (changeInfo.status === 'complete' && tab.active) {
    console.log(`Tab updated: ${tabId}`);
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
    console.log(`Notified side panel of tab change: ${tabId}`);
  } catch (error) {
    console.log('Side panel not active or error:', error.message);
  }
}
