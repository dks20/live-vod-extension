// js/background/messageHandlers.js
// ─────────────────────────────────────────────────────────────────────────────
// This file is the brain of the background service worker.
// Every message that popup.js (or content.js) sends via chrome.runtime.sendMessage
// lands here, gets routed to the right handler function, and gets a reply sent back.
//
// HOW THE PIECES FIT TOGETHER:
//   popup.js  ──sendMessage──►  background.js  ──routes to──►  messageHandlers.js
//                                                                      │
//                                ┌─────────────────────────────────────┤
//                                ▼                                     ▼
//                        hook.js (in tab page)               s3Upload.js / dns.js
//
// MULTI-STREAM RECORDING FLOW (end-to-end):
//   1. popup clicks "+ Add Stream"    → SET_SESSION    → registers tab in storage
//   2. popup clicks "REC"             → START_CAPTURE  → tells hook.js in that tab to start MediaRecorder
//   3. popup polls every 2s           → GET_STATS      → hook.js returns duration + bytes recorded so far
//   4. popup clicks "STOP" / timer    → STOP_CAPTURE   → hook.js finalises the Blob, sends back metadata
//   5. popup clicks "Send to Mediascan" → UPLOAD_CAPTURED_RECORDING → reads blob in 8 MB chunks and uploads to S3
//   6. popup clicks "✕" on a session  → REMOVE_SESSION → cleans up storage slot
//
// SESSION STATE:
//   Stored in chrome.storage.session under the key "mseSessions".
//   Format: { [tabId]: { tabId, frameId, tabTitle, tabUrl, addedAt } }
//   frameId is null until START_CAPTURE finds which iframe the video is in.
// ─────────────────────────────────────────────────────────────────────────────

// dns.js resolves IP addresses; storage.js opens IndexedDB; automation.js runs batch jobs;
// s3Upload.js handles the multipart upload to S3.
import { fastIPv4, recursiveIPv4 } from '../utils/dns.js';
import { openDB } from '../utils/storage.js';
import { runBatchAutomation } from './automation.js';
import { uploadRecordingMultipartFromProvider } from '../utils/s3Upload.js';

// ─── Constants ───────────────────────────────────────────────────────────────
// Each upload chunk is 8 MB — large enough to be efficient, small enough to
// stay well under Chrome's message-passing size limit (~64 MB).
const STREAM_UPLOAD_CHUNK_SIZE = 8 * 1024 * 1024;
// Up to 3 chunks fly in parallel per upload — balances speed vs. memory.
const STREAM_PARALLEL_UPLOADS  = 3;
// Hard cap so one user can't accidentally monopolise the background SW.
// To increase in the future: change this one number. Nothing else needs touching.
const MAX_SESSIONS             = 3;

// ─── Storage helpers ─────────────────────────────────────────────────────────
// All session state lives in chrome.storage.session so it survives popup
// close/reopen but is wiped when the browser closes (no stale data on next launch).

// Reads the full sessions map. Returns {} if nothing is stored yet.
async function getSessions() {
    const { mseSessions = {} } = await chrome.storage.session.get('mseSessions');
    return mseSessions;
}

// Writes the updated sessions map back to storage.
async function saveSessions(sessions) {
    await chrome.storage.session.set({ mseSessions: sessions });
}

// ─── executeInRecorderFrame ───────────────────────────────────────────────────
// Runs a function inside the tab's page context (MAIN world) so it can access
// window.__MSE_* helpers that hook.js injected.
//
// WHY two attempts?
//   Videos often play inside an <iframe> (e.g. an embedded player), not the top
//   frame. We store the exact frameId after START_CAPTURE so future calls skip
//   the expensive "search every frame" step. If frameId is unknown we fan out to
//   all frames and pick the first frame that returns a real result.
async function executeInRecorderFrame({ tabId, frameId, func, args = [] }) {
    // Fast path — we already know which frame has the recorder.
    const targeted = typeof frameId === 'number'
        ? await chrome.scripting.executeScript({
              target: { tabId, frameIds: [frameId] },
              world:  'MAIN',
              func,
              args
          }).catch(() => null)
        : null;

    const targetedValue = targeted?.[0]?.result;
    // If the targeted frame returned something meaningful, use it directly.
    if (targetedValue !== null && targetedValue !== undefined) {
        return targetedValue;
    }

    // Slow path — search every frame in the tab and return the first useful result.
    const fallback = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        world:  'MAIN',
        func,
        args
    });

    const best = fallback.find(r => r?.result !== null && r?.result !== undefined);
    return best?.result ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// HANDLER FUNCTIONS
// Each exported function below handles exactly one message type.
// They are wired up to their message key inside setupMessageRouter() at the bottom.
// ─────────────────────────────────────────────────────────────────────────────

// handleGetCurrentStream
// background.js keeps an in-memory Map (tabIdToLatest) of the latest media URLs
// seen per tab (populated by the webRequest listener in background.js).
// The popup calls this to fill in the M3U8 / TS / FLV url fields automatically.
export function handleGetCurrentStream(tabIdToLatest, message, _sender, sendResponse) {
    const data = tabIdToLatest.get(message.tabId) || {};
    console.log(`Popup requested data for tab (${message.tabId}, ${message.tabUrl}):`, data.lastAny);
    sendResponse({
        tabUrl:    data.tabUrl    ?? null,
        lastAny:   data.lastAny   ?? null,  // most recent URL of any media type
        m3u8:      data.m3u8      ?? null,  // HLS stream URL
        ts:        data.ts        ?? null,  // raw MPEG-TS segment URL
        flv:       data.flv       ?? null,  // Flash video stream URL
        language:  data.language  ?? null,
        iframeSrc: data.iframeSrc ?? null,  // source of any iframe hosting the player
    });
}

// handleResolveIP
// The sports screenshot overlay shows the IP of the infringing site.
// We try a fast DNS-over-HTTPS lookup first; if that fails we fall back to
// a recursive resolver. Both live in dns.js.
export async function handleResolveIP(message, _sender, sendResponse) {
    const hostname = new URL(message.url).hostname;
    const fast = await fastIPv4(hostname);
    // Fast path succeeded — respond immediately.
    if (fast) { console.log('⚡ FAST IPv4:', fast); sendResponse({ ip: fast, method: 'FAST' }); return; }
    // Fast path failed — try the slower recursive lookup.
    const rec = await recursiveIPv4(hostname);
    console.log('🔍 RECURSIVE IPv4:', rec);
    sendResponse({ ip: rec, method: 'RECURSIVE' });
}

// ─── Session management ───────────────────────────────────────────────────────
// A "session" = one browser tab the user has chosen to record from.
// Sessions are stored in chrome.storage.session so they survive popup close/reopen.

// handleSetSession
// Called when the user clicks "+ Add Stream" in the popup.
// Adds the tab to the sessions map if it isn't already there.
// Rejects with MAX_SESSIONS code if 5 tabs are already registered.
export async function handleSetSession(message, _sender, sendResponse) {
    const { tabId, tabTitle, tabUrl } = message;
    if (!tabId) { sendResponse({ success: false, error: 'tabId required' }); return; }

    const sessions = await getSessions();

    if (!sessions[tabId]) {
        // Check cap before adding a new slot.
        const count = Object.keys(sessions).length;
        if (count >= MAX_SESSIONS) {
            console.warn(`[MSE][BG] Max sessions (${MAX_SESSIONS}) already reached`);
            sendResponse({ success: false, error: `Max ${MAX_SESSIONS} streams reached`, code: 'MAX_SESSIONS' });
            return;
        }
        // frameId starts null — it gets filled in by handleStartCapture once we
        // know which iframe the video is actually playing in.
        sessions[tabId] = { tabId, frameId: null, tabTitle: tabTitle || '', tabUrl: tabUrl || '', addedAt: Date.now() };
        await saveSessions(sessions);
        console.log(`[MSE][BG] Session added tabId=${tabId}  total=${Object.keys(sessions).length}`);
    }
    // If already registered, we still reply success (idempotent).
    sendResponse({ success: true, sessionCount: Object.keys(sessions).length });
}

// handleRemoveSession
// Called when the user clicks ✕ on a session row, or after a successful upload.
// Just deletes the storage slot — the popup handles UI cleanup on its side.
export async function handleRemoveSession(message, _sender, sendResponse) {
    const sessions = await getSessions();
    delete sessions[message.tabId];
    await saveSessions(sessions);
    console.log(`[MSE][BG] Session removed tabId=${message.tabId}`);
    sendResponse({ success: true });
}

// handleListSessions
// Called by the popup on open (or tab change) to re-hydrate the Active Streams
// panel in case the popup was closed while recordings were in progress.
export async function handleListSessions(_message, _sender, sendResponse) {
    const sessions = await getSessions();
    sendResponse({ sessions });
}

// handleGetTargetTab
// Legacy compatibility — older code paths that don't know about multi-stream
// just ask "which tab should I talk to?" and we hand back the last registered one.
export async function handleGetTargetTab(_message, _sender, sendResponse) {
    const sessions = await getSessions();
    const ids = Object.keys(sessions);
    sendResponse({ tabId: ids.length > 0 ? Number(ids[ids.length - 1]) : null });
}

// ─── Stats ────────────────────────────────────────────────────────────────────
// Stats (duration, bytes recorded, is-recording flag) live inside hook.js in the
// tab's page. We reach them by sending a GET_STATS message to content.js, which
// posts it to hook.js via window.postMessage and relays the reply back.

// handleGetStats
// Called by the popup every 2 seconds while a session is recording to update
// the live "● 1m 23s  48.2 MB" badge on the session row.
export async function handleGetStats(message, _sender, sendResponse) {
    const sessions = await getSessions();

    let tabId = message?.tabId;
    if (!tabId) {
        // Backward compat: if no tabId was given, use the first session in the list.
        const ids = Object.keys(sessions);
        tabId = ids.length > 0 ? Number(ids[0]) : null;
    }

    // No sessions at all — return zeroed stats so the popup doesn't crash.
    if (!tabId) { sendResponse({ segments: 0, size: 0, duration: 0, recording: false }); return; }

    const frameId = sessions[tabId]?.frameId;
    let result = null;

    // Fast path — we already know the exact frame the recorder is in.
    if (typeof frameId === 'number') {
        result = await chrome.tabs.sendMessage(tabId, { type: 'GET_STATS' }, { frameId }).catch(() => null);
    }

    // Slow path — frameId not stored yet, so ask every frame and pick the best answer.
    // "Best" = the frame that has recorded the most bytes (it's the one with the video).
    if (!result) {
        let frames = [];
        try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }
        const results = await Promise.all(
            frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'GET_STATS' }, { frameId: f.frameId }).catch(() => null))
        );
        const filtered = results.filter(Boolean);
        result = filtered.reduce(
            (a, b) => (b?.size || 0) > (a?.size || 0) ? b : a,
            { segments: 0, size: 0, duration: 0, recording: false }
        );
    }

    sendResponse(result || { segments: 0, size: 0, duration: 0, recording: false });
}

// handleGetAllStats
// Same as GET_STATS but for ALL registered sessions at once.
// The popup calls this on open / tab-change instead of sending one GET_STATS per
// session, cutting N round-trips down to 1 and making the panel re-hydrate faster.
// Returns: { statsByTabId: { [tabId]: { segments, size, duration, recording } } }
export async function handleGetAllStats(_message, _sender, sendResponse) {
    const sessions = await getSessions();
    const entries  = Object.entries(sessions);

    // Query all sessions in parallel — no need to wait for one before starting the next.
    const results = await Promise.all(
        entries.map(async ([tidStr, session]) => {
            const tabId   = Number(tidStr);
            const frameId = session?.frameId;
            let stat      = null;

            // Try the stored frameId first (fast).
            if (typeof frameId === 'number') {
                stat = await chrome.tabs.sendMessage(tabId, { type: 'GET_STATS' }, { frameId }).catch(() => null);
            }

            // Fall back to all-frames search if needed.
            if (!stat) {
                let frames = [];
                try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }
                const allResults = await Promise.all(
                    frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'GET_STATS' }, { frameId: f.frameId }).catch(() => null))
                );
                const filtered = allResults.filter(Boolean);
                stat = filtered.reduce(
                    (a, b) => (b?.size || 0) > (a?.size || 0) ? b : a,
                    { segments: 0, size: 0, duration: 0, recording: false }
                );
            }

            return [tabId, stat || { segments: 0, size: 0, duration: 0, recording: false }];
        })
    );

    const statsByTabId = Object.fromEntries(results);
    sendResponse({ statsByTabId });
}

// ─── Recording ────────────────────────────────────────────────────────────────
// Recording is done entirely inside the tab's page by hook.js (MAIN world).
// The background SW acts as a middleman: it injects commands and reads results
// via chrome.scripting.executeScript / chrome.tabs.sendMessage.

// handleStartCapture
// Sends a START_CAPTURE message to every frame in the tab.
// hook.js (content script, MAIN world) responds { success: true } from the frame
// that actually found a playing <video> element.
// We remember that winning frameId so future stat polls and stop calls go
// directly to the right frame without searching again.
export async function handleStartCapture(message, _sender, sendResponse) {
    const sessions = await getSessions();
    const tabId = message?.tabId;

    if (!tabId) { sendResponse({ error: 'tabId required' }); return; }
    // Tab must have been registered with SET_SESSION first.
    if (!sessions[tabId]) { sendResponse({ error: 'Tab not registered as a session. Call SET_SESSION first.' }); return; }

    // Get all frames in the tab — the video might be inside an <iframe>.
    let frames = [];
    try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }
    console.log(`[MSE][BG] START_CAPTURE tabId=${tabId} frames=${frames.length}`);

    // Broadcast START_CAPTURE to every frame simultaneously.
    const results = await Promise.all(
        frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'START_CAPTURE' }, { frameId: f.frameId }).catch(() => null))
    );

    const successIdx = results.findIndex(r => r?.success);
    const filtered   = results.filter(Boolean);

    // Save the winning frameId — all future GET_STATS / STOP_CAPTURE calls will
    // use this directly instead of fanning out to all frames again.
    if (successIdx >= 0 && frames[successIdx]) {
        sessions[tabId].frameId = frames[successIdx].frameId;
        await saveSessions(sessions);
    }

    if (filtered.some(r => r?.success) && message?.durationSec) {
        // Fallback Maximum Wait Limit: 133% of requested time to avoid waiting forever if stream completely dies
        const maxWaitSec = Math.ceil(message.durationSec * 1.33);
        chrome.alarms.create(`auto-stop-${tabId}`, { delayInMinutes: maxWaitSec / 60 });
        console.log(`[MSE][BG] Set MAXIMUM wait limit alarm for tabId=${tabId} in ${maxWaitSec}s`);
    }

    // Reply with the successful result, or the first non-null result, or an error.
    sendResponse(filtered.find(r => r?.success) || filtered[0] || { error: 'No response from any frame' });
}

// handleStopCapture
// Calls window.__MSE_EXTRACT_RECORDING__() in the tab's page via executeScript.
// hook.js stops the MediaRecorder, assembles the Blob, and returns metadata
// (filename, size, duration, mimeType). The actual Blob stays in page memory
// until UPLOAD_CAPTURED_RECORDING reads it in slices.
export async function handleStopCapture(message, _sender, sendResponse) {
    const sessions = await getSessions();
    const tabId = message?.tabId;

    if (!tabId)           { sendResponse({ error: 'tabId required' }); return; }
    if (!sessions[tabId]) { sendResponse({ error: 'No active session for this tab' }); return; }

    // Clear any pending auto-stop alarm so it doesn't fire if the user manually stops early
    chrome.alarms.clear(`auto-stop-${tabId}`);

    const frameId = sessions[tabId].frameId;

    try {
        const bgStart = performance.now();
        // If we know the frame, target it directly; otherwise search all frames.
        const target  = (typeof frameId === 'number')
            ? { tabId, frameIds: [frameId] }
            : { tabId, allFrames: true };

        // executeScript runs in the MAIN world so it can access window.__MSE_EXTRACT_RECORDING__.
        const results = await chrome.scripting.executeScript({
            target,
            world: 'MAIN',
            func: async () => {
                if (typeof window.__MSE_EXTRACT_RECORDING__ !== 'function') return null;
                return await window.__MSE_EXTRACT_RECORDING__();
            }
        });
        const executeScriptMs = Math.round(performance.now() - bgStart);

        // Find the first frame that returned a successful result.
        const best = results?.find(r => r?.result?.success);
        if (best?.result) {
            console.log(`[MSE][BG] STOP_CAPTURE tabId=${tabId} finalized in ${executeScriptMs}ms`);
            sendResponse({ ...best.result, backgroundTimingMs: executeScriptMs, usedFrameId: frameId ?? null });
        } else {
            // No frame had an active recorder — video may not have been playing.
            console.warn(`[MSE][BG] STOP_CAPTURE tabId=${tabId} no successful frame`);
            sendResponse({ error: 'No active recorder. Is video playing?', backgroundTimingMs: executeScriptMs, usedFrameId: frameId ?? null });
        }
    } catch (e) {
        console.error(`[MSE][BG] STOP_CAPTURE tabId=${tabId} error:`, e);
        sendResponse({ error: e.message });
    }
}

// handleUploadCapturedRecording
// This is the most complex handler — it reads the recorded Blob from the tab's
// page memory and streams it to S3 in chunks.
//
// Why chunks?
//   Chrome's message-passing limit is ~64 MB. A recording can be several hundred
//   MB, so we can't send it all at once. Instead we call
//   window.__MSE_READ_RECORDING_SLICE_BASE64__(start, end) in the tab to get
//   one 8 MB slice at a time as a base64 data URL, then pass it to s3Upload.js.
//
// Flow:
//   1. Ask hook.js for recording metadata (size, mimeType, filename)
//   2. Tell s3Upload.js to start a multipart upload — it requests presigned URLs
//      from the backend one part at a time
//   3. For each part, read the corresponding slice from the tab page
//   4. After all parts are uploaded, call s3Upload.js to complete the upload
//   5. Tell hook.js to free the Blob from page memory
export async function handleUploadCapturedRecording(message, _sender, sendResponse) {
    const sessions = await getSessions();
    const tabId = message?.tabId;

    if (!tabId) {
        sendResponse({ error: 'tabId required', code: 'NO_TABID' });
        return;
    }
    if (!sessions[tabId]) {
        sendResponse({ error: 'No session found for this tab', code: 'NO_SESSION' });
        return;
    }

    const frameId         = sessions[tabId].frameId;
    const chunkSize       = message?.chunkSize       || STREAM_UPLOAD_CHUNK_SIZE;
    const parallelUploads = message?.parallelUploads || STREAM_PARALLEL_UPLOADS;

    try {
        // Generate a unique ID for this video — used as the S3 key prefix.
        const videoId = crypto.randomUUID();
        console.log(`[MSE][BG] upload start tabId=${tabId} videoId=${videoId} chunkSize=${chunkSize} parallel=${parallelUploads}`);

        // Step 1: Read metadata from hook.js (size, filename, mimeType).
        // The Blob itself stays in the tab page — we only transfer it in slices below.
        const meta = await executeInRecorderFrame({
            tabId,
            frameId,
            func: () => {
                if (typeof window.__MSE_GET_RECORDING_META__ !== 'function') return null;
                return window.__MSE_GET_RECORDING_META__();
            }
        });

        // If recording was never finalised (STOP_CAPTURE wasn't called), bail out.
        if (!meta?.recordingReady || !meta?.size) {
            sendResponse({ error: 'No finalized recording found. Please record again.', code: 'NO_RECORDING_BUFFER' });
            return;
        }

        // Steps 2-4: s3Upload.js handles presigned URLs and part assembly.
        // It calls readChunkDataUrl() below for each 8 MB part.
        const uploadResult = await uploadRecordingMultipartFromProvider({
            videoId,
            fileSize:    meta.size,
            contentType: message?.contentType || meta.mimeType,
            filename:    message?.filename    || meta.filename,
            chunkSize,
            parallelUploads,
            // Called once per chunk — reads [start, end) bytes from the tab page as base64.
            readChunkDataUrl: async (start, end) => {
                return await executeInRecorderFrame({
                    tabId,
                    frameId,
                    func: async (sliceStart, sliceEnd) => {
                        if (typeof window.__MSE_READ_RECORDING_SLICE_BASE64__ !== 'function') return null;
                        return await window.__MSE_READ_RECORDING_SLICE_BASE64__(sliceStart, sliceEnd);
                    },
                    args: [start, end]
                });
            }
        });

        // Step 5: Tell hook.js to free the Blob — we no longer need it.
        // .catch(() => null) so a cleanup failure doesn't fail the whole upload.
        await executeInRecorderFrame({
            tabId,
            frameId,
            func: () => {
                if (typeof window.__MSE_CLEAR_RECORDING_BUFFER__ !== 'function') return null;
                return window.__MSE_CLEAR_RECORDING_BUFFER__();
            }
        }).catch(() => null);

        sendResponse({
            success: true,
            ...uploadResult,
            IsVideoUploaded: true,
            code: 'UPLOAD_SUCCESS'
        });
        console.log(`[MSE][BG] upload complete tabId=${tabId} videoId=${videoId} size=${uploadResult.fileSize}B`);
    } catch (err) {
        const statusCode = err?.message?.match(/\(\d+\)/)?.[0] || 'unknown';
        console.error(`[MSE][BG] UPLOAD_CAPTURED_RECORDING tabId=${tabId} failed`, { error: err?.message, statusCode });

        // Map HTTP status codes to readable error codes so the popup can show a specific message.
        let errorCode = 'UPLOAD_FAILED';
        if (err?.message?.includes('(400)')) errorCode = 'INVALID_REQUEST';
        if (err?.message?.includes('(401)')) errorCode = 'UNAUTHORIZED';
        if (err?.message?.includes('(403)')) errorCode = 'FORBIDDEN';
        if (err?.message?.includes('(409)')) errorCode = 'CONFLICT';
        if (err?.message?.includes('(500)')) errorCode = 'SERVER_ERROR';

        sendResponse({
            error: err?.message || 'Recording upload failed',
            IsVideoUploaded: false,
            code: errorCode
        });
    }
}

// ─── Job saving (YouTube capture button) ─────────────────────────────────────

// handleSaveJob (internal helper — not exported directly to the router)
// Saves a URL into the platform's IndexedDB job store.
// Called when the user clicks a "Capture" button injected by content.js on YouTube.
// Returns { status: 'ok' | 'exists' | 'limit' | 'error' }.
export async function handleSaveJob({ url, platform }) {
    console.log(`⚙️ Handling save job for platform: ${platform}, url: ${url}`);
    try {
        const db        = await openDB();
        const storeName = `${platform}_jobs`;
        const tx        = db.transaction(storeName, 'readwrite');
        const store     = tx.objectStore(storeName);

        // Enforce a 100-URL cap per platform so storage doesn't grow unbounded.
        const count = await new Promise((res, rej) => {
            const req = store.count();
            req.onsuccess = () => res(req.result);
            req.onerror   = () => rej(req.error);
        });
        if (count >= 100) { tx.abort(); console.warn('⚠️ Job limit reached for', platform); return { status: 'limit' }; }

        // Reject duplicates — same URL shouldn't be saved twice.
        const existing = await new Promise((res, rej) => {
            const req = store.get(url);
            req.onsuccess = () => res(req.result);
            req.onerror   = () => rej(req.error);
        });
        if (existing) { tx.abort(); console.log('Job already exists:', url); return { status: 'exists' }; }

        // Save the job as 'pending' — automation.js will pick it up later.
        await new Promise((res, rej) => {
            const req = store.add({ url, platform, status: 'pending', created: Date.now() });
            req.onsuccess = () => res();
            req.onerror   = () => rej(req.error);
        });

        console.log('✅ Job saved successfully');
        // Notify the popup so it can refresh the URL list immediately.
        chrome.runtime.sendMessage({ type: 'JOB_SAVED', platform }).catch(() => { });
        return { status: 'ok' };
    } catch (err) {
        console.error('💥 Error saving job:', err);
        return { status: 'error', error: err.message };
    }
}

// handleSaveJobMsg — thin wrapper that makes handleSaveJob work as a message handler.
export async function handleSaveJobMsg(message, _sender, sendResponse) {
    console.log('💾 Saving job in background:', message);
    const reply = await handleSaveJob(message).catch(err => ({ status: 'error', error: err.message }));
    console.log('Reply from handleSaveJob:', reply);
    sendResponse(reply);
}

// ─── Automation ───────────────────────────────────────────────────────────────

// handleOpenAndCapture
// Triggered by the popup's "Run Automation" button.
// Opens tabs one by one and fills in forms automatically (see automation.js).
// Safety rule: NEVER run automation while a stream is recording — the background
// SW can't open new tabs safely while a MediaRecorder is active in another tab.
export async function handleOpenAndCapture(message, _sender, { isRunning, setRunning, setTabId }) {
    // Prevent double-trigger if user clicks the button twice.
    if (isRunning()) {
        console.log('⚙️ Already running, ignoring duplicate trigger.');
        return;
    }

    // Check every registered session to see if any is still recording.
    const sessions  = await getSessions();
    const sessionIds = Object.keys(sessions);
    for (const tidStr of sessionIds) {
        const tabId = Number(tidStr);
        let frames = [];
        try { frames = await chrome.webNavigation.getAllFrames({ tabId }) || []; } catch (_) { }
        // Ask hook.js in every frame whether MediaRecorder is active.
        const results = await Promise.all(
            frames.map(f => chrome.tabs.sendMessage(tabId, { type: 'GET_STATS' }, { frameId: f.frameId }).catch(() => null))
        );
        const isRecording = results.filter(Boolean).some(r => r?.recording);
        if (isRecording) {
            console.warn(`[MSE][BG] Automation blocked — stream tabId=${tabId} is still recording. Stop recording first.`);
            // Push an AUTOMATION_BLOCKED message to the popup so it can show the error toast.
            chrome.runtime.sendMessage({
                type: 'AUTOMATION_BLOCKED',
                reason: 'Stream recording in progress. Stop all recordings before running automation.'
            }).catch(() => {});
            return;
        }
    }

    // All clear — hand off to automation.js.
    await runBatchAutomation(message.platform, { isRunning, setRunning, setTabId, formData: message.formData });
}


// ─────────────────────────────────────────────────────────────────────────────
// MESSAGE ROUTER
// ─────────────────────────────────────────────────────────────────────────────
// setupMessageRouter is called once from background.js on service-worker startup.
// It registers a single chrome.runtime.onMessage listener that dispatches every
// incoming message to the right handler above.
//
// THREE dispatch modes:
//   FIRE_AND_FORGET — handler runs async, no reply expected (e.g. openAndCapture).
//                     Must return false so Chrome doesn't keep the message port open.
//   SYNC_HANDLERS   — handler is synchronous and calls sendResponse immediately.
//                     Must return false for the same reason.
//   async (default) — handler is async and will call sendResponse later.
//                     Must return true to tell Chrome to keep the port open.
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
        REMOVE_SESSION:             handleRemoveSession,
        LIST_SESSIONS:              handleListSessions,
        GET_TARGET_TAB:             handleGetTargetTab,   // legacy compat
        // ── Recording (all messages carry a tabId) ──────────────────────────────
        GET_STATS:                  handleGetStats,
        GET_ALL_STATS:              handleGetAllStats,
        START_CAPTURE:              handleStartCapture,
        STOP_CAPTURE:               handleStopCapture,
        UPLOAD_CAPTURED_RECORDING:  handleUploadCapturedRecording,
        // ── Automation & job saving ─────────────────────────────────────────────
        openAndCapture:             (msg, sdr) => handleOpenAndCapture(msg, sdr, { isRunning, setRunning, setTabId }),
        SAVE_JOB:                   handleSaveJobMsg,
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

    // Handle auto-stop alarms for background recording sessions
    chrome.alarms.onAlarm.addListener((alarm) => {
        if (alarm.name.startsWith('auto-stop-')) {
            const tabId = parseInt(alarm.name.split('-')[2]);
            console.log(`[MSE][BG] Auto-stop alarm triggered for tabId=${tabId}`);
            // Call handleStopCapture directly; no sendResponse needed since it's background-driven
            handleStopCapture({ tabId }, {}, () => {});
        }
    });
}
