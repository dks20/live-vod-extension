// js/background/messageHandlers.js
// ─────────────────────────────────────────────────────────────────────────────
// This file handles all messages sent from popup.js to the background.
//
// How Chrome messaging works:
//   popup.js  →  chrome.runtime.sendMessage({ type/action: '...', ...data })
//                         ↓
//   background.js  →  chrome.runtime.onMessage.addListener(...)
//                         ↓
//   This file routes each message to the correct handler function.
// ─────────────────────────────────────────────────────────────────────────────

import { fastIPv4, recursiveIPv4 } from '../utils/dns.js';
import { openDB } from '../utils/storage.js';
import { runBatchAutomation } from './automation.js';

// ─────────────────────────────────────────────────────────────────────────────
// HANDLER FUNCTIONS
// Each function handles one specific message type from the popup.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * getCurrentStream
 * Popup asks: "What media URL is playing in tab X right now?"
 * We look up our in-memory tabIdToLatest map and reply with whatever we found.
 */
export function handleGetCurrentStream(tabIdToLatest, message, _sender, sendResponse) {
    const data = tabIdToLatest.get(message.tabId) || {};
    console.log(`Popup requested data for tab (${message.tabId}):`, data.lastAny);
    sendResponse({
        tabUrl: data.tabUrl ?? null,
        lastAny: data.lastAny ?? null,
        m3u8: data.m3u8 ?? null,
        ts: data.ts ?? null,
        flv: data.flv ?? null,
        language: data.language ?? null,
        iframeSrc: data.iframeSrc ?? null,
    });
}

/**
 * RESOLVE_IP
 * Popup asks: "What is the IP address of this URL's hostname?"
 * Tries a fast DNS lookup first; falls back to a slower recursive lookup.
 */
export async function handleResolveIP(message, _sender, sendResponse) {
    const hostname = new URL(message.url).hostname;

    // Try fast DNS first (usually resolves in <100ms)
    const fast = await fastIPv4(hostname);
    if (fast) {
        console.log('⚡ FAST IPv4:', fast);
        sendResponse({ ip: fast, method: 'FAST' });
        return;
    }

    // Fallback: slower recursive DNS lookup
    const rec = await recursiveIPv4(hostname);
    console.log('🔍 RECURSIVE IPv4:', rec);
    sendResponse({ ip: rec, method: 'RECURSIVE' });
}

/**
 * SET_TARGET_TAB
 * Popup says: "Remember this tab ID — it's the one we want to record from."
 * Saves it to Chrome session storage so it survives between popup opens.
 */
export async function handleSetTargetTab(message, _sender, sendResponse) {
    await chrome.storage.session.set({ mseTargetTabId: message.tabId });
    sendResponse({ success: true });
}

/**
 * GET_TARGET_TAB
 * Popup asks: "Which tab are we currently set to record?"
 * Reads the tab ID we saved earlier in SET_TARGET_TAB.
 */
export async function handleGetTargetTab(_message, _sender, sendResponse) {
    const { mseTargetTabId } = await chrome.storage.session.get('mseTargetTabId');
    sendResponse({ tabId: mseTargetTabId || null });
}

/**
 * GET_STATS
 * Popup asks: "How much video has been recorded so far?"
 * Sends a GET_STATS message to every iframe in the target tab,
 * then returns whichever frame has the most data recorded.
 */
export async function handleGetStats(_message, _sender, sendResponse) {
    const { mseTargetTabId: tabId } = await chrome.storage.session.get('mseTargetTabId');

    // No tab selected yet — return empty stats
    if (!tabId) { sendResponse({ segments: 0, size: 0, duration: 0, recording: false }); return; }

    // Get all frames (iframes) in the target tab
    let frames = [];
    try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }

    // Ask every frame for its stats in parallel
    const results = await Promise.all(
        frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'GET_STATS' }, { frameId: f.frameId }).catch(() => null))
    );

    // Pick the frame with the most recorded data
    const filtered = results.filter(Boolean);
    const best = filtered.reduce(
        (a, b) => (b?.size || 0) > (a?.size || 0) ? b : a,
        { segments: 0, size: 0, duration: 0, recording: false }
    );
    sendResponse(best);
}

/**
 * START_CAPTURE
 * Popup says: "Start recording the video in the target tab."
 * Sends START_CAPTURE to every iframe in the tab — the one with the
 * video player will respond with success.
 */
export async function handleStartCapture(_message, _sender, sendResponse) {
    const { mseTargetTabId: tabId } = await chrome.storage.session.get('mseTargetTabId');

    // No tab selected — can't start
    if (!tabId) { sendResponse({ error: 'No tab selected' }); return; }

    // Get all frames in the target tab
    let frames = [];
    try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }

    // Send START_CAPTURE to all frames in parallel
    const results = await Promise.all(
        frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'START_CAPTURE' }, { frameId: f.frameId }).catch(() => null))
    );

    // Return the first successful response (or the first response, or an error)
    const filtered = results.filter(Boolean);
    sendResponse(filtered.find(r => r?.success) || filtered[0] || { error: 'No response from any frame' });
}

/**
 * STOP_CAPTURE
 * Popup says: "Stop recording and download the captured video."
 * Injects a script into the target tab that calls __MSE_TRIGGER_DOWNLOAD__,
 * a function set up by the content script when recording started.
 */
export async function handleStopCapture(_message, _sender, sendResponse) {
    const { mseTargetTabId: tabId } = await chrome.storage.session.get('mseTargetTabId');

    if (!tabId) { sendResponse({ error: 'No tab set' }); return; }

    try {
        // Run the download trigger in all frames (it's a no-op in frames without a recorder)
        const results = await chrome.scripting.executeScript({
            target: { tabId, allFrames: true },
            world: 'MAIN', // run in the page's JS context (not extension context)
            func: async () => {
                if (typeof window.__MSE_TRIGGER_DOWNLOAD__ !== 'function') return null;
                return await window.__MSE_TRIGGER_DOWNLOAD__();
            }
        });

        // Return whichever frame successfully triggered the download
        const best = results?.find(r => r?.result?.success);
        sendResponse(best?.result || { error: 'No active recorder. Is video playing?' });
    } catch (e) {
        sendResponse({ error: e.message });
    }
}

/**
 * handleSaveJob (internal helper — not directly exposed to the router)
 * Saves one URL as a pending job in IndexedDB.
 * Checks: limit (max 100 jobs) and duplicate (same URL already saved).
 *
 * Uses a single readwrite transaction for both the count check and the add,
 * which is faster and avoids race conditions.
 *
 * Returns: { status: 'ok' | 'exists' | 'limit' | 'error' }
 */
export async function handleSaveJob({ url, platform }) {
    console.log(`⚙️ Handling save job for platform: ${platform}, url: ${url}`);
    try {
        const db = await openDB();
        const storeName = `${platform}_jobs`;

        // Open a single readwrite transaction for the whole operation
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);

        // Check if we've hit the 100-job limit
        const count = await new Promise((res, rej) => {
            const req = store.count();
            req.onsuccess = () => res(req.result);
            req.onerror = () => rej(req.error);
        });
        if (count >= 100) { tx.abort(); console.warn('⚠️ Job limit reached for', platform); return { status: 'limit' }; }

        // Check if this URL is already saved (avoids duplicates)
        const existing = await new Promise((res, rej) => {
            const req = store.get(url);
            req.onsuccess = () => res(req.result);
            req.onerror = () => rej(req.error);
        });
        if (existing) { tx.abort(); console.log('Job already exists:', url); return { status: 'exists' }; }

        // All clear — save the new job as "pending"
        await new Promise((res, rej) => {
            const req = store.add({ url, platform, status: 'pending', created: Date.now() });
            req.onsuccess = () => res();
            req.onerror = () => rej(req.error);
        });

        console.log('✅ Job saved successfully');

        // Notify the side panel so the URL list updates immediately
        chrome.runtime.sendMessage({ type: 'JOB_SAVED', platform }).catch(() => {});

        return { status: 'ok' };
    } catch (err) {
        console.error('💥 Error saving job:', err);
        return { status: 'error', error: err.message };
    }
}

/**
 * SAVE_JOB (message handler wrapper)
 * Receives the SAVE_JOB message from popup, calls handleSaveJob,
 * then sends the result back to the popup.
 */
export async function handleSaveJobMsg(message, _sender, sendResponse) {
    console.log('💾 Saving job in background:', message);
    const reply = await handleSaveJob(message).catch(err => ({ status: 'error', error: err.message }));
    console.log('Reply from handleSaveJob:', reply);
    sendResponse(reply);
}

/**
 * openAndCapture (fire-and-forget)
 * Popup says: "Start the automation — open each URL, take a screenshot, upload."
 * Popup does NOT wait for a reply (fire-and-forget).
 * If automation is already running, this is safely ignored.
 */
export async function handleOpenAndCapture(message, _sender, { isRunning, setRunning, setTabId }) {
    if (!isRunning()) {
        // Pass formData from the message so uploadBatch can include form fields in the POST
        await runBatchAutomation(message.platform, { isRunning, setRunning, setTabId, formData: message.formData });
    } else {
        console.log('⚙️ Already running, ignoring duplicate trigger.');
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// MESSAGE ROUTER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * setupMessageRouter
 * Called once on extension startup (from background_test.js).
 * Registers a single chrome.runtime.onMessage listener that routes every
 * incoming message to the correct handler function above.
 *
 * Chrome messaging rule:
 *   - Return false  → channel closes immediately (sync or fire-and-forget)
 *   - Return true   → channel stays open until sendResponse() is called (async)
 *
 * We have 3 handler types:
 *   1. FIRE_AND_FORGET — popup doesn't wait for a reply at all (e.g. openAndCapture)
 *   2. SYNC_HANDLERS   — reply sent immediately with no async work (e.g. getCurrentStream)
 *   3. ASYNC (default) — does DB/network work before replying (e.g. SAVE_JOB, GET_STATS)
 */
export function setupMessageRouter({ tabIdToLatest, isRunning, setRunning, setTabId }) {

    // These handlers never call sendResponse — popup just triggers them and moves on
    const FIRE_AND_FORGET = new Set(['openAndCapture']);

    // These handlers reply immediately without any async work
    const SYNC_HANDLERS = new Set(['getCurrentStream']);

    // Directory: message name → handler function
    const MESSAGE_HANDLERS = {
        getCurrentStream: (msg, sdr, sr) => handleGetCurrentStream(tabIdToLatest, msg, sdr, sr),
        openAndCapture: (msg, sdr) => handleOpenAndCapture(msg, sdr, { isRunning, setRunning, setTabId }),
        RESOLVE_IP: handleResolveIP,
        SET_TARGET_TAB: handleSetTargetTab,
        GET_TARGET_TAB: handleGetTargetTab,
        GET_STATS: handleGetStats,
        START_CAPTURE: handleStartCapture,
        STOP_CAPTURE: handleStopCapture,
        SAVE_JOB: handleSaveJobMsg,
    };

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

        // Some messages use "type", others use "action" — check both
        const key = message.type || message.action;
        const handler = MESSAGE_HANDLERS[key];

        // Unknown message — ignore it, close channel immediately
        if (!handler) return false;

        // Type 1: Fire-and-forget — run the handler but don't wait for reply
        if (FIRE_AND_FORGET.has(key)) {
            handler(message, sender).catch(err =>
                console.error(`[onMessage] fire-and-forget '${key}' threw:`, err)
            );
            return false; // close channel immediately
        }

        // Type 2: Sync — reply is sent immediately inside the handler
        if (SYNC_HANDLERS.has(key)) {
            if (message.tabId) handler(message, sender, sendResponse);
            return false; // channel can close, reply already sent
        }

        // Type 3: Async — handler needs time to do DB/network work before replying
        // Return true to keep the channel open until sendResponse() is called
        handler(message, sender, sendResponse).catch(err => {
            console.error(`[onMessage] handler '${key}' threw:`, err);
            try { sendResponse({ error: err.message }); } catch (_) { }
        });
        return true; // keep channel open
    });
}
