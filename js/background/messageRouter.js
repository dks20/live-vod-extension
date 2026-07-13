// js/background/messageRouter.js
// ─────────────────────────────────────────────────────────────────────────────
// Message router for the background service worker.
//
// Split out from messageHandlers.js so the dispatch table is visible
// without scrolling past 400+ lines of handler implementations.
// The handlers themselves (and their shared helpers) live next door in
// messageHandlers.js.
//
// THREE dispatch modes:
//   FIRE_AND_FORGET — handler runs async, no reply expected (e.g. openAndCapture).
//                     Must return false so Chrome doesn't keep the message port open.
//   SYNC_HANDLERS   — handler is synchronous and calls sendResponse immediately.
//                     Must return false for the same reason.
//   async (default) — handler is async and will call sendResponse later.
//                     Must return true to tell Chrome to keep the port open.
// ─────────────────────────────────────────────────────────────────────────────

import {
    handleGetCurrentStream,
    handleResolveIP,
    handleSetSession,
    handleRemoveSession,
    handleListSessions,
    handleGetStats,
    handleGetAllStats,
    handleStartCapture,
    handleStopCapture,
    handleUploadCapturedRecording,
    handleOpenAndCapture,
} from './messageHandlers.js';


export function setupMessageRouter({ tabIdToLatest, isRunning, setRunning, setTabId }) {

    // openAndCapture starts automation — fire and forget, no reply needed.
    const FIRE_AND_FORGET = new Set(['openAndCapture']);
    // getCurrentStream reads from an in-memory Map — instant, no await needed.
    const SYNC_HANDLERS   = new Set(['getCurrentStream']);

    // One entry per message type/action. Order doesn't matter — it's a lookup table.
    const MESSAGE_HANDLERS = {
        // ── Media stream sniffing ───────────────────────────────────────────────
        getCurrentStream:           (msg, sdr, sr) => handleGetCurrentStream(tabIdToLatest, msg, sdr, sr),
        RESOLVE_IP:                 handleResolveIP,
        // ── Session lifecycle (multi-stream panel) ──────────────────────────────
        SET_SESSION:                handleSetSession,
        REMOVE_SESSION:            handleRemoveSession,
        LIST_SESSIONS:             handleListSessions,
        // ── Recording (all messages carry a tabId) ──────────────────────────────
        GET_STATS:                  handleGetStats,
        GET_ALL_STATS:              handleGetAllStats,
        START_CAPTURE:              handleStartCapture,
        STOP_CAPTURE:               handleStopCapture,
        UPLOAD_CAPTURED_RECORDING:  handleUploadCapturedRecording,
        // ── Automation ───────────────────────────────────────────────────────────
        openAndCapture:             (msg, sdr) => handleOpenAndCapture(msg, sdr, { isRunning, setRunning, setTabId }),
    };

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        // Accept both message.type (new convention) and message.action (legacy).
        const key     = message.type || message.action;
        const handler = MESSAGE_HANDLERS[key];

        // Unknown message type — ignore it and don't keep the port open.
        if (!handler) return false;

        // Fire-and-forget: kick off async work but don't wait for a reply.
        if (FIRE_AND_FORGET.has(key)) {
            handler(message, sender).catch(err =>
                console.error(`[onMessage] fire-and-forget '${key}' threw:`, err)
            );
            return false; // port can close immediately
        }

        // Synchronous handler: calls sendResponse inline, no async work.
        if (SYNC_HANDLERS.has(key)) {
            if (message.tabId) handler(message, sender, sendResponse);
            return false; // port can close immediately
        }

        // Async handler: call it and keep the port open (return true) so
        // sendResponse is still valid when the promise resolves.
        handler(message, sender, sendResponse).catch(err => {
            console.error(`[onMessage] handler '${key}' threw:`, err);
            try { sendResponse({ error: err.message }); } catch (_) { }
        });
        return true; // keep message port open until sendResponse is called
    });

    // Handle auto-stop alarms for background recording sessions.
    // Fires when a recording exceeds its duration limit while the popup is closed.
    chrome.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name.startsWith('auto-stop-')) {
            const tabId = parseInt(alarm.name.split('-')[2]);
            console.log(`[MSE][BG] Auto-stop alarm triggered for tabId=${tabId}`);
            // Call handleStopCapture directly; no sendResponse needed since it's background-driven
            handleStopCapture({ tabId }, {}, () => {});
        }
    });
}