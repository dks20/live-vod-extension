// js/background/messageRouter.js
//
// Routes messages from popup/content scripts to the right handler function.
// The handlers themselves live in messageHandlers.js — this file is just the
// dispatch table plus Chrome's onMessage plumbing.
//
// Chrome onMessage rule: return true if the handler will call sendResponse
// asynchronously later; return false to close the message port immediately.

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

// Playwright queue manager for all social platforms.
import { runPlaywrightBatchAutomation, stopPlaywrightAutomation } from './playwrightAutomation.js';


export function setupMessageRouter({ tabIdToLatest, isRunning, setRunning, setTabId }) {

    // These actions start work but never reply — the port closes right away.
    const NO_REPLY = new Set(['openAndCapture', 'stop_automation']);

    // These reply synchronously — the handler calls sendResponse itself, immediately.
    const SYNC_REPLY = new Set(['getCurrentStream']);

    const MESSAGE_HANDLERS = {
        // Media stream sniffing
        getCurrentStream:           (msg, sdr, sr) => handleGetCurrentStream(tabIdToLatest, msg, sdr, sr),
        RESOLVE_IP:                 handleResolveIP,
        // Session lifecycle (multi-stream panel)
        SET_SESSION:                handleSetSession,
        REMOVE_SESSION:            handleRemoveSession,
        LIST_SESSIONS:             handleListSessions,
        // Recording (all messages carry a tabId)
        GET_STATS:                  handleGetStats,
        GET_ALL_STATS:              handleGetAllStats,
        START_CAPTURE:              handleStartCapture,
        STOP_CAPTURE:               handleStopCapture,
        UPLOAD_CAPTURED_RECORDING:  handleUploadCapturedRecording,
        // Automation — TikTok captures in the visible browser (needs the user's
        // login session); all other platforms go to the Playwright native worker.
        openAndCapture: (msg, sdr) => {
            if (msg.platform === 'tiktok') {
                return handleOpenAndCapture(msg, sdr, { isRunning, setRunning, setTabId });
            }
            return runPlaywrightBatchAutomation(msg.platform, { formData: msg.formData });
        },
        // Graceful stop for both automation paths.
        stop_automation: () => {
            setRunning(false);
            stopPlaywrightAutomation();
        },
    };

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        // message.type is the current convention; message.action is legacy.
        const key     = message.type || message.action;
        const handler = MESSAGE_HANDLERS[key];

        if (!handler) return false;

        // No reply expected — start the work, close the port.
        if (NO_REPLY.has(key)) {
            handler(message, sender).catch(err =>
                console.error(`[onMessage] '${key}' failed:`, err)
            );
            return false;
        }

        // Sync reply — handler calls sendResponse itself, right now.
        if (SYNC_REPLY.has(key)) {
            if (message.tabId) handler(message, sender, sendResponse);
            return false;
        }

        // Async reply — keep the port open until the handler's promise settles.
        handler(message, sender, sendResponse).catch(err => {
            console.error(`[onMessage] '${key}' failed:`, err);
            try { sendResponse({ error: err.message }); } catch (_) { }
        });
        return true;
    });

    // Auto-stop: fired when a background recording exceeds its time limit
    // while the popup is closed.
    chrome.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name.startsWith('auto-stop-')) {
            const tabId = parseInt(alarm.name.split('-')[2]);
            console.log(`[MSE][BG] Auto-stop alarm triggered for tabId=${tabId}`);
            // No sendResponse here — this is alarm-driven, not message-driven.
            handleStopCapture({ tabId }, {}, () => {});
        }
    });
}