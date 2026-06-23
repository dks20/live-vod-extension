// ─────────────────────────────────────────────────────────────────────────────
// capture.js
//
// This file handles TWO things:
//   1. SCREENSHOT  — taking, saving, clearing screenshots in the popup
//   2. MULTI-STREAM RECORDING — adding streams, recording, stopping, uploading
//
// HOW RECORDING WORKS (simple version):
//   User adds a tab as a "stream" → background SW registers it → popup shows a row
//   User clicks REC → background tells hook.js in that tab to start recording
//   Every 1 second → popup asks background for duration/size and updates the row
//   User clicks STOP → background extracts the recorded blob and gives us metadata
//   User clicks "Send to Mediascan" → popup uploads each stream one by one to S3
// ─────────────────────────────────────────────────────────────────────────────

import { elements } from './dom.js';
import {
    displayLoadingErrorMessage as showErrorMessage,
    displaySuccessMessage as showSuccess,
    addTextOverlay
} from '../utils/ui.js';
import {
    getCurrentPlatform,
    isSportsPlatform,
    isSocialPlatform,
    isMarketplacePlatform,
    getScreenshot,
    setCapturedScreenshot,
    MAX_VIDEO_DURATION,
    setCapturedVideo,
    getCapturedVideo,
    getAllCapturedVideos,
    clearAllCapturedVideos
} from '../config.js';

// ─────────────────────────────────────────────────────────────────────────────
// SECTION 1: SCREENSHOT
// ─────────────────────────────────────────────────────────────────────────────

// Returns the current time in UTC as a readable string e.g. "Thu, 02 Apr 2026 11:30:00 GMT (UTC)"
export function getSystemTimeUTC() {
    return new Date().toUTCString() + " (UTC)";
}

// Takes a screenshot of the visible tab. Retries up to maxRetries times if it fails.
// This handles cases where the tab is still loading or temporarily unavailable.
export async function captureScreenshotWithRetry(maxRetries = 5, delayMs = 1000) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            return await chrome.tabs.captureVisibleTab();
        } catch (error) {
            console.error(`Screenshot attempt ${attempt} failed:`, error);
            if (attempt >= maxRetries) throw new Error("Failed to capture screenshot after multiple attempts");
            // Wait before retrying
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }
}

// Takes a screenshot and stamps it with a text overlay:
//   - For SPORTS tabs: shows the current URL, IP address, source URL, M3U8 URL, timestamp
//   - For SOCIAL tabs: shows the source URL and timestamp
//   - For anything else: just the timestamp
// The final image is saved in memory and shown in the popup preview area.
export async function refreshScreenshot() {
    try {
        const screenshotData = await captureScreenshotWithRetry();
        const timestamp = getSystemTimeUTC();
        let overlayText = "";

        if (!screenshotData) {
            console.warn("⚠️ No screenshot data captured.");
            showErrorMessage("Failed to capture screenshot");
            return;
        }

        if (isSportsPlatform(getCurrentPlatform())) {
            // Sports platform: include URL, IP, source URL, M3U8 stream URL
            const sourceUrlValue = document.getElementById("currentSourceUrlInput")?.value || "";
            const currentUrl = document.getElementById("currentInfringingUrlInput")?.value || "";
            // Ask the background SW to resolve the IP address of the infringing URL
            const ip = await new Promise(resolve =>
                chrome.runtime.sendMessage({ type: "RESOLVE_IP", url: currentUrl }, r => resolve(r?.ip || "N/A"))
            );
            overlayText = [
                `Current URL: ${currentUrl}`,
                `IP Address: ${ip}`,
                `Source URL: ${sourceUrlValue}`,
                `M3U8 URL: ${document.getElementById("currentM3u8UrlInput")?.value || ""}`,
                `Captured: ${timestamp}`
            ].filter(Boolean).join("\n");
        } else if (isSocialPlatform(getCurrentPlatform())) {
            // Social platform: just the source URL and timestamp
            overlayText = [
                `Source Url: ${document.getElementById("currentInfringingUrlInput")?.value || ""}`,
                `Captured: ${timestamp}`
            ].filter(Boolean).join("\n");
        } else if (isMarketplacePlatform(getCurrentPlatform())) {
            // Marketplace platform: listing URL and timestamp
            overlayText = [
                `Listing Url: ${document.getElementById("currentInfringingUrlInput")?.value || ""}`,
                `Captured: ${timestamp}`
            ].filter(Boolean).join("\n");
        } else {
            // Fallback: timestamp only
            overlayText = `Captured: ${timestamp}`;
        }

        // Burn the text into the screenshot image
        const finalScreenshot = await addTextOverlay(screenshotData, overlayText);
        setCapturedScreenshot(finalScreenshot);

        // Update the <img> preview element in the popup
        const img = document.getElementById("screenshotPreview");
        if (img) { img.src = getScreenshot(); img.style.display = "block"; }

        console.log("📸 Screenshot refreshed");
        showSuccess("Screenshot refreshed successfully!");
    } catch (error) {
        console.error("⚠️ Screenshot failed:", error);
        showErrorMessage("Failed to refresh screenshot");
    }
}

// Clears the saved screenshot and hides the preview image in the popup.
export const clearScreenshot = () => {
    setCapturedScreenshot(null);
    const img = document.getElementById("screenshotPreview");
    if (img) { img.src = ""; img.style.display = "none"; }
    console.log("🗑️ Screenshot cleared");
};

// ─────────────────────────────────────────────────────────────────────────────
// SECTION 2: MULTI-STREAM RECORDING
// ─────────────────────────────────────────────────────────────────────────────

// sessionStates holds the popup-side state for each recording session.
// It's a Map where the key is tabId (number) and the value is an object:
//   { recording, statsTimer, autoStopTimer, actionInProgress }
//
// NOTE: This only lives in popup memory. When the popup is closed and reopened,
// checkAllSessionStates() re-hydrates it by asking the background SW what's active.
const sessionStates = new Map();

// previewUrls holds the blob:// URL for each finished recording, keyed by tabId.
// Created in the tab's page via URL.createObjectURL(), relayed here for preview.
// Revoked when the session is removed to avoid memory leaks.
const previewUrls = new Map();

// ─── Formatting helpers ────────────────────────────────────────────────────────

// Converts a raw byte count into a readable string like "5.2 MB" or "200 KB"
function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const k = 1024, s = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return (bytes / Math.pow(k, i)).toFixed(1) + ' ' + s[i];
}

// Converts a seconds count into a readable duration like "1m 23s" or "45s"
function formatDuration(sec) {
    sec = Math.floor(sec || 0);
    const m = Math.floor(sec / 60), s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

// ─── Session Row UI Builder ────────────────────────────────────────────────────

// Creates and returns the full HTML row element for one stream session.
// Each row shows: [#] [tab title & URL] [status badge] [REC/STOP button] [✕ remove]
// The row is injected into #sessionList in popup.html.
function createSessionRow(tabId, tabTitle, tabUrl) {
    const row = document.createElement('div');
    row.id = `session-row-${tabId}`;
    row.dataset.tabId = tabId;
    row.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 7px 10px;
        margin-top: 6px;
        background:rgba(255,255,255,0.05);
        border: 1px solid rgba(255,255,255,0.12);
        border-radius: 8px;
    `;

    // ── Numbered badge (1, 2, 3...) ──
    const sessionList = document.getElementById('sessionList');
    const idx = sessionList ? sessionList.children.length + 1 : 1;
    const idxBadge = document.createElement('span');
    idxBadge.textContent = idx;
    idxBadge.style.cssText = `
        min-width:20px; height:20px; line-height:20px; text-align:center;
        background:#1a3a6b; color:#efc774; border-radius:50%;
        font-size:11px; font-weight:700; flex-shrink:0;
    `;

    // ── Tab title + URL info block ──
    const info = document.createElement('div');
    info.style.cssText = 'flex:1; min-width:0;';
    const titleEl = document.createElement('div');
    titleEl.style.cssText = 'color:#fff; font-size:12px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
    // Use tab title, or fall back to just the hostname if no title
    titleEl.textContent = tabTitle || new URL(tabUrl).hostname;
    const urlEl = document.createElement('div');
    urlEl.style.cssText = 'color:rgba(255,255,255,0.45); font-size:10px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;';
    urlEl.textContent = tabUrl;
    info.append(titleEl, urlEl);

    // ── Status badge (IDLE / ● REC / ✅ done / ❌ error) ──
    const status = document.createElement('span');
    status.id = `session-status-${tabId}`;
    status.style.cssText = `
        font-size:10px; font-weight:700; padding:2px 7px;
        border-radius:12px; white-space:nowrap; flex-shrink:0;
        background:rgba(255,255,255,0.1); color:rgba(255,255,255,0.5);
    `;
    status.textContent = 'IDLE';

    // ── REC / STOP toggle button ──
    // Clicking this button calls handleRecordForSession(tabId) which starts or stops recording
    const recBtn = document.createElement('button');
    recBtn.id = `session-rec-btn-${tabId}`;
    recBtn.type = 'button';
    recBtn.style.cssText = `
        display:flex; align-items:center; gap:5px;
        padding:4px 10px; border-radius:16px;
        border:1px solid rgba(255,255,255,0.2);
        background:#fff; color:#374151;
        font-size:11px; font-weight:700; cursor:pointer;
        transition:all 0.2s; flex-shrink:0;
    `;
    recBtn.innerHTML = '<span style="width:8px;height:8px;background:#ef4444;border-radius:50%;display:inline-block;"></span> REC';

    // Simple duration selector — sits right next to the REC button.
    const durSelect = document.createElement('select');
    durSelect.id = `session-dur-${tabId}`;
    durSelect.style.cssText = `
        padding:3px 4px; border-radius:10px; font-size:10px; font-weight:700;
        border:1px solid rgba(255,255,255,0.2); background:#1a3a6b;
        color:#efc774; cursor:pointer; flex-shrink:0;
    `;
    [['3 min', 180], ['5 min', 300], ['8 min', 480]].forEach(([label, sec]) => {
        const opt = document.createElement('option');
        opt.value = sec;
        opt.textContent = label;
        durSelect.appendChild(opt);
    });
    // Prevent dropdown click from bubbling up to the row.
    durSelect.onclick = (e) => e.stopPropagation();

    // REC click: read chosen duration and start. STOP click: stop recording.
    recBtn.onclick = () => {
        const state = sessionStates.get(tabId);
        if (!state || state.actionInProgress) return;
        if (state.recording) { handleRecordForSession(tabId); return; }
        startRecordingSession(tabId, Number(durSelect.value));
    };

    // ── Remove button (✕) ──
    // Clicking this removes the session from the panel and tells the background to clean up
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.title = 'Remove stream';
    removeBtn.textContent = '✕';
    removeBtn.style.cssText = `
        border:none; background:rgba(172,0,17,0.7); color:#fff;
        width:20px; height:20px; border-radius:50%;
        font-size:11px; cursor:pointer; flex-shrink:0;
        line-height:20px; padding:0; text-align:center;
    `;
    removeBtn.onclick = () => removeSession(tabId);

    row.append(idxBadge, info, status, durSelect, recBtn, removeBtn);
    return row;
}

// Updates the status badge text and colour on a session row.
// type can be: 'idle', 'recording', 'done', 'uploading', 'error'
function setSessionStatus(tabId, text, type = 'idle') {
    const el = document.getElementById(`session-status-${tabId}`);
    if (!el) return;
    // Each status type has its own colour scheme
    const styles = {
        idle: 'background:rgba(255,255,255,0.1); color:rgba(255,255,255,0.5);',
        recording: 'background:rgba(239,68,68,0.18); color:#f87171;',   // red-ish
        done: 'background:rgba(40,167,69,0.18); color:#4ade80;',   // green-ish
        uploading: 'background:rgba(251,191,36,0.18); color:#fbbf24;',  // yellow-ish
        error: 'background:rgba(239,68,68,0.18); color:#f87171;',   // red-ish
    };
    el.style.cssText = `
        font-size:10px; font-weight:700; padding:2px 7px;
        border-radius:12px; white-space:nowrap; flex-shrink:0;
        ${styles[type] || styles.idle}
    `;
    el.textContent = text;
}

// Changes the look of the REC/STOP button on a session row.
// state can be: 'recording' (show STOP), 'waiting' (show Wait..., disabled), or anything else (show REC)
function setSessionRecBtn(tabId, state) {
    const btn = document.getElementById(`session-rec-btn-${tabId}`);
    const sel = document.getElementById(`session-dur-${tabId}`);
    if (!btn) return;
    if (state === 'recording') {
        btn.innerHTML = `<span style="width:8px;height:8px;background:#ef4444;border-radius:50%;display:inline-block;animation:recPulse 1s infinite;"></span> STOP`;
        btn.style.background = '#fff0f0';
        btn.disabled = false;
        if (sel) sel.disabled = true;  // lock the dropdown while recording
    } else if (state === 'waiting') {
        btn.innerHTML = '<span style="width:8px;height:8px;background:#888;border-radius:50%;display:inline-block;"></span> Wait...';
        btn.style.background = '#f0f0f0';
        btn.disabled = true;
        if (sel) sel.disabled = true;
    } else {
        btn.innerHTML = '<span style="width:8px;height:8px;background:#ef4444;border-radius:50%;display:inline-block;"></span> REC';
        btn.style.background = '#fff';
        btn.disabled = false;
        if (sel) sel.disabled = false; // unlock when idle
    }
}

// setSessionPreview: Called when VIDEO_PREVIEW_READY arrives for a session.
// Stores the blob URL and adds a ▶ preview button to that session's row.
// Clicking ▶ opens the existing preview modal with that stream's video.
export function setSessionPreview(tabId, previewUrl) {
    if (!tabId || !previewUrl) return;

    // Replace any previous preview URL for this tab
    if (previewUrls.has(tabId)) URL.revokeObjectURL(previewUrls.get(tabId));
    previewUrls.set(tabId, previewUrl);

    const row = document.getElementById(`session-row-${tabId}`);
    if (!row) return;

    // Remove stale preview button if row was re-used
    row.querySelector('.session-preview-btn')?.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'session-preview-btn';
    btn.title = 'Preview recording';
    btn.textContent = '▶';
    btn.style.cssText = `
        border:none; background:rgba(99,179,237,0.2); color:#63b3ed;
        width:20px; height:20px; border-radius:50%;
        font-size:10px; cursor:pointer; flex-shrink:0;
        line-height:20px; padding:0; text-align:center;
    `;
    btn.onclick = (e) => {
        e.stopPropagation();
        const url = previewUrls.get(tabId);
        if (!url) return;
        const container = document.getElementById('videoPreviewContainer');
        const video = document.getElementById('previewVideo');
        const closeBtn = document.getElementById('closePreviewBtn');
        if (!container || !video) return;
        video.src = url;
        container.style.display = 'block';
        container.dataset.previewTabId = String(tabId); // track which stream is showing
        if (closeBtn) {
            closeBtn.onclick = () => {
                container.style.display = 'none';
                container.dataset.previewTabId = '';
                video.removeAttribute('src');
                video.load();
                // Do NOT revoke here — user may want to preview again until session is removed
            };
        }
    };

    // Insert before the ✕ remove button (always the last child)
    row.insertBefore(btn, row.lastElementChild);
}

// Updates the "📦 X streams ready to upload • Y MB total" info line below the session list.
// Called whenever a recording finishes or an upload completes.
function updateUploadQueueInfo() {
    const el = document.getElementById('uploadQueueInfo');
    if (!el) return;
    const all = getAllCapturedVideos();
    const count = all.length;
    if (count === 0) {
        el.textContent = ''; // Nothing to show if no recordings are ready
    } else {
        const totalMB = all.reduce((s, v) => s + (v.size || 0), 0) / (1024 * 1024);
        el.textContent = `📦 ${count} stream${count > 1 ? 's' : ''} ready to upload  •  ${totalMB.toFixed(1)} MB total`;
    }
}

// ─── Public: Session Lifecycle ────────────────────────────────────────────────

// updateSessionPanelVisibility: Single source of truth for panel + Add Stream button visibility.
// Rules:
//   - LIVE mode → always show panel (so user can always add streams)
//   - Any mode with ≥1 session → show panel (recordings must stay visible everywhere)
//   - No sessions + not LIVE → hide panel
// Also controls the "+ Add Stream" button — LIVE only.
export function updateSessionPanelVisibility() {
    const panel = document.getElementById('streamSessionsPanel');
    const addStreamBtn = document.getElementById('addStreamBtn');
    if (!panel) return;
    const isLive = getCurrentPlatform() === 'live';
    const hasSessions = sessionStates.size > 0;
    panel.style.display = (isLive || hasSessions) ? 'block' : 'none';
    if (addStreamBtn) addStreamBtn.style.display = isLive ? 'flex' : 'none';
}

// addSession: Registers a browser tab as a recording session.
// Called from popup.js when the user clicks "+ Add Stream".
// Steps:
//   1. Tell the background SW to register this tab (max 5 sessions allowed)
//   2. Create local popup state for this tab
//   3. Add the session row to the UI
export async function addSession(tabId, tabTitle, tabUrl) {
    if (!tabId) return;

    // Tell the background SW to register this tab so it can route messages to it
    const reply = await chrome.runtime.sendMessage({
        type: 'SET_SESSION',
        tabId,
        tabTitle: tabTitle || '',
        tabUrl: tabUrl || ''
    }).catch(() => null);

    // If the background says we've hit the limit, show an error and stop
    if (reply?.code === 'MAX_SESSIONS') {
        showErrorMessage(reply.error || 'Max 5 streams reached');
        return;
    }
    if (!reply?.success) {
        showErrorMessage(reply?.error || 'Could not register stream');
        return;
    }

    // Set up local popup-side state for this session (recording timers etc.)
    if (!sessionStates.has(tabId)) {
        sessionStates.set(tabId, {
            recording: false,
            statsTimer: null,       // setInterval handle for polling live stats
            autoStopTimer: null,    // setTimeout handle for auto-stop at max duration
            actionInProgress: false // prevents double-clicks on REC/STOP
        });
    }

    // Inject the row into the session list (avoid duplicates)
    const sessionList = document.getElementById('sessionList');
    if (sessionList && !document.getElementById(`session-row-${tabId}`)) {
        const row = createSessionRow(tabId, tabTitle, tabUrl);
        sessionList.appendChild(row);
    }

    updateSessionPanelVisibility();
}

// removeSession: Removes a session from the UI and unregisters it in the background SW.
// If the session is currently recording, the user must confirm before it is deleted.
export async function removeSession(tabId) {
    const state = sessionStates.get(tabId);

    // If actively recording, confirm before removing (the recording will be lost)
    if (state?.recording) {
        const ok = confirm('Stream is still recording. Stop and remove?');
        if (!ok) return;
        // Clean up the recording timers
        clearInterval(state.statsTimer);
        clearTimeout(state.autoStopTimer);
    }

    // Remove local state and any saved captured video for this tab
    sessionStates.delete(tabId);
    setCapturedVideo(tabId, null);

    // Revoke the blob preview URL for this tab (frees page memory)
    if (previewUrls.has(tabId)) {
        URL.revokeObjectURL(previewUrls.get(tabId));
        previewUrls.delete(tabId);
    }

    // If the preview modal is currently showing this stream, close it
    const container = document.getElementById('videoPreviewContainer');
    const video = document.getElementById('previewVideo');
    if (container?.dataset.previewTabId === String(tabId)) {
        container.style.display = 'none';
        container.dataset.previewTabId = '';
        if (video) { video.removeAttribute('src'); video.load(); }
    }

    // Tell the background SW to delete the session
    await chrome.runtime.sendMessage({ type: 'REMOVE_SESSION', tabId }).catch(() => null);

    // Remove the row from the UI
    document.getElementById(`session-row-${tabId}`)?.remove();

    updateUploadQueueInfo();
    updateSessionPanelVisibility();
}

// ─── Private: Recording Lifecycle ─────────────────────────────────────────────

// pollStats: Called every 1 second while a session is recording.
// Asks the background for the current recording duration and size, then updates the row.
async function pollStats(tabId) {
    try {
        const s = await chrome.runtime.sendMessage({ type: 'GET_STATS', tabId });
        if (s?.recording) {
            if (s.buffering) {
                // 'uploading' style is yellow/orange
                setSessionStatus(tabId, `⚠️ Buffering ${formatDuration(s.duration)}  ${formatBytes(s.size)}`, 'uploading');
            } else {
                setSessionStatus(tabId, `● REC ${formatDuration(s.duration)}  ${formatBytes(s.size)}`, 'recording');
            }
        }
    } catch (_) { /* silently ignore — tab may have closed */ }
}

// startRecordingSession: Tells the background SW to start recording in the given tab.
// durationSec is chosen by the user via the picker (180 / 300 / 480). It overrides MAX_VIDEO_DURATION.
async function startRecordingSession(tabId, durationSec = MAX_VIDEO_DURATION) {
    const state = sessionStates.get(tabId);
    if (!state) return;

    // Disable the button while we wait for the background to respond
    setSessionRecBtn(tabId, 'waiting');
    setSessionStatus(tabId, 'Starting...', 'idle');

    try {
        // Tell background SW to inject the MediaRecorder into the tab and start recording.
        // We pass durationSec so the background can set an alarm to auto-stop it
        // even if the user closes the side panel.
        const start = await chrome.runtime.sendMessage({ type: 'START_CAPTURE', tabId, durationSec });
        if (start?.error) {
            setSessionStatus(tabId, '❌ ' + start.error, 'error');
            setSessionRecBtn(tabId, 'idle');
            return;
        }

        // Mark as recording and start the stats poll + auto-stop timer.
        // 2000ms interval: still feels live to the user, half the messages vs 1000ms.
        // Auto-stop fires at the duration the user picked (3 / 5 / 8 min).
        state.recording = true;
        state.statsTimer = setInterval(() => pollStats(tabId), 2000);
        state.autoStopTimer = setTimeout(() => stopRecordingSession(tabId, true), durationSec * 1000);

        // Update the row button and status to show STOP + live counter
        setSessionRecBtn(tabId, 'recording');
        setSessionStatus(tabId, '● REC 0s  0 B', 'recording');
    } catch (e) {
        setSessionStatus(tabId, '❌ ' + e.message, 'error');
        setSessionRecBtn(tabId, 'idle');
    }
}

// stopRecordingSession: Tells the background SW to stop recording and save the captured video.
// auto=true means it was triggered by the automatic max-duration timer (not the user clicking STOP).
async function stopRecordingSession(tabId, auto = false) {
    const state = sessionStates.get(tabId);
    if (!state?.recording) return; // Nothing to stop if not currently recording

    // Mark it as not recording immediately to prevent double-execution
    // (e.g. if the user clicks stop while an auto-stop alarm is already firing)
    state.recording = false;

    // Stop the stats poll and auto-stop timer
    clearInterval(state.statsTimer);
    clearTimeout(state.autoStopTimer);
    state.statsTimer = state.autoStopTimer = null;

    // Show the "Saving..." spinnerless wait state while the background finalises the blob
    setSessionRecBtn(tabId, 'waiting');
    setSessionStatus(tabId, auto ? 'Auto-stopping...' : 'Saving...', 'idle');

    // Show a "Saving... Xs" counter so the user knows it hasn't frozen
    let waitSec = 0;
    const waitInterval = setInterval(() => {
        waitSec++;
        setSessionStatus(tabId, `Saving... ${waitSec}s`, 'idle');
    }, 1000);

    try {
        // Ask the background to stop MediaRecorder and hand back the blob metadata.
        // This can take a while (up to 120s) for large recordings.
        const reply = await chrome.runtime.sendMessage({ type: 'STOP_CAPTURE', tabId });

        if (reply?.success) {
            // Get the tab info (for URL/title) so we can store it with the video
            const tab = await chrome.tabs.get(tabId).catch(() => null);

            // Store the captured video metadata into the global Map (config.js)
            // The actual blob stays in the tab's memory until upload time.
            setCapturedVideo(tabId, {
                recordingMode: 'streamed',
                filename: reply.filename || null,
                mimeType: reply.mimeType || null,
                size: reply.size || null,
                duration: reply.duration || null,
                tabId,
                tabUrl: tab?.url || null,
                tabTitle: tab?.title || null,
                platform: 'live'
            });

            // Show the ✅ done badge with final duration and size
            setSessionStatus(tabId, `✅ ${formatDuration(reply.duration)}  ${formatBytes(reply.size)}`, 'done');
            updateUploadQueueInfo(); // Update the "X streams ready to upload" line
        } else {
            setSessionStatus(tabId, '❌ ' + (reply?.error || 'Failed'), 'error');
        }
    } catch (e) {
        setSessionStatus(tabId, '❌ ' + e.message, 'error');
    } finally {
        // Always clear the wait counter even if an error occurred
        clearInterval(waitInterval);
    }

    // Reset state so the row can be interacted with again
    setSessionRecBtn(tabId, 'idle');
    state.actionInProgress = false;
}

// handleRecordForSession: Called when the user clicks STOP on a row that was
// restored after popup re-open (the picker already handled the start path).
export async function handleRecordForSession(tabId) {
    const state = sessionStates.get(tabId);
    if (!state || state.actionInProgress) return;

    state.actionInProgress = true;
    try {
        if (state.recording) {
            await stopRecordingSession(tabId, false);
        } else {
            // Fallback: start with max duration if called without the picker.
            await startRecordingSession(tabId, MAX_VIDEO_DURATION);
            state.actionInProgress = false;
        }
    } catch (e) {
        state.actionInProgress = false;
    }
}

// ─── Public: Restore Sessions After Popup Re-open ─────────────────────────────

// checkAllSessionStates: Called when the popup opens (or the tab changes).
// Uses a single GET_ALL_STATS message so the SW queries all sessions in parallel
// instead of the popup sending N individual GET_STATS messages sequentially.
export async function checkAllSessionStates() {
    try {
        // One round-trip: get both the session registry and live stats together.
        const [sessionsReply, statsReply] = await Promise.all([
            chrome.runtime.sendMessage({ type: 'LIST_SESSIONS' }),
            chrome.runtime.sendMessage({ type: 'GET_ALL_STATS' })
        ]);

        const sessions = sessionsReply?.sessions || {};
        const statsByTabId = statsReply?.statsByTabId || {};

        // Fetch all live tab info in parallel (title/url for row labels).
        const tabIds = Object.keys(sessions).map(Number);
        const tabInfos = await Promise.all(tabIds.map(id => chrome.tabs.get(id).catch(() => null)));
        const tabMap = Object.fromEntries(tabIds.map((id, i) => [id, tabInfos[i]]));

        const list = document.getElementById('sessionList');

        for (const [tidStr, meta] of Object.entries(sessions)) {
            const tabId = Number(tidStr);

            // Create local state slot if it doesn't exist yet.
            if (!sessionStates.has(tabId)) {
                sessionStates.set(tabId, {
                    recording: false, statsTimer: null, autoStopTimer: null, actionInProgress: false
                });
            }

            // Re-render the row if the popup was closed and reopened (row would be gone).
            if (list && !document.getElementById(`session-row-${tabId}`)) {
                const tab = tabMap[tabId];
                const row = createSessionRow(tabId, tab?.title || meta.tabTitle, tab?.url || meta.tabUrl);
                list.appendChild(row);
            }

            // Apply the stats we already fetched — no extra messages needed.
            const s = statsByTabId[tabId];
            const state = sessionStates.get(tabId);
            if (s?.recording) {
                // Session is live — resume the stats poll and show the STOP button.
                state.recording = true;
                if (!state.statsTimer) state.statsTimer = setInterval(() => pollStats(tabId), 2000);
                setSessionRecBtn(tabId, 'recording');

                if (s.buffering) {
                    setSessionStatus(tabId, `⚠️ Buffering ${formatDuration(s.duration)}  ${formatBytes(s.size)}`, 'uploading');
                } else {
                    setSessionStatus(tabId, `● REC ${formatDuration(s.duration)}  ${formatBytes(s.size)}`, 'recording');
                }
            } else {
                // Not recording — check if we have a finalized recording.
                let v = getCapturedVideo(tabId);
                // If it auto-stopped while the panel was closed, we must reconstruct it from background stats
                if (!v && s?.meta) {
                    v = {
                        recordingMode: 'streamed',
                        filename: s.meta.filename,
                        mimeType: s.meta.mimeType,
                        size: s.meta.size,
                        duration: s.meta.duration,
                        tabId,
                        tabUrl: tab?.url || meta.tabUrl,
                        tabTitle: tab?.title || meta.tabTitle,
                        platform: 'live'
                    };
                    setCapturedVideo(tabId, v);
                }

                if (v) {
                    setSessionStatus(tabId, `✅ ${formatDuration(v.duration)}  ${formatBytes(v.size)}`, 'done');
                }
            }

        }

        updateUploadQueueInfo();
        updateSessionPanelVisibility();
    } catch (e) {
        // Expected on first run when no sessions exist yet.
        console.log('[MSE] checkAllSessionStates error:', e);
    }
}

// ─── Public: Per-Tab Upload ───────────────────────────────────────────────────

// uploadCurrentSession: Uploads the recording for a single tab (if one exists).
// Called from popup.js when the user clicks "Send to Mediascan".
// After a successful upload, clears the stored video and updates the row status.
// Returns the S3 upload result on success, or null if no video exists / upload failed.
export async function uploadCurrentSession(tabId) {
    const v = getCapturedVideo(tabId);
    if (!v) return null; // No recording for this tab

    const { filename, mimeType } = v;
    setSessionStatus(tabId, '⬆ Uploading...', 'uploading');

    try {
        const upResult = await chrome.runtime.sendMessage({
            type: 'UPLOAD_CAPTURED_RECORDING',
            tabId,
            filename,
            contentType: mimeType
        });

        if (upResult?.success) {
            setCapturedVideo(tabId, null); // clear so it won't be re-uploaded
            updateUploadQueueInfo();
            // Remove the session row and clean up all state (preview URL, background session)
            await removeSession(tabId);
            return upResult;
        } else {
            setSessionStatus(tabId, '❌ Upload failed', 'error');
            return null;
        }
    } catch (err) {
        setSessionStatus(tabId, '❌ Error', 'error');
        return null;
    }
}
