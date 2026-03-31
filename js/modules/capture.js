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
    getScreenshot,
    setCapturedScreenshot,
    MAX_VIDEO_DURATION,
    setCapturedVideo
} from '../config.js';

/**
 * Get current system time in UTC
 */
export function getSystemTimeUTC() {
    return new Date().toUTCString() + " (UTC)";
}

/**
 * Capture screenshot with retry logic
 */
export async function captureScreenshotWithRetry(maxRetries = 5, delayMs = 1000) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const screenshot = await chrome.tabs.captureVisibleTab();
            return screenshot;
        } catch (error) {
            console.error(`Screenshot attempt ${attempt} failed:`, error);
            if (attempt >= maxRetries) {
                throw new Error("Failed to capture screenshot after multiple attempts");
            }
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }
}

/**
 * Refresh screenshot
 */
export async function refreshScreenshot() {
    try {
        const screenshotData = await captureScreenshotWithRetry();
        const timestamp = getSystemTimeUTC();
        let overlayText = "";

        // Defensive: if screenshot failed
        if (!screenshotData) {
            console.warn("⚠️ No screenshot data captured.");
            showErrorMessage("Failed to capture screenshot");
            return;
        }

        // Decide overlay text based on currentPage
        if (isSportsPlatform(getCurrentPlatform())) {
            // Single URL inputs now
            const sourceUrlInput = document.getElementById("currentSourceUrlInput");
            const sourceUrlValue = sourceUrlInput ? sourceUrlInput.value : "";
            const currentUrl = document.getElementById("currentInfringingUrlInput").value || "";

            // Fetch IP from service worker
            const ip = await new Promise((resolve) => {
                chrome.runtime.sendMessage(
                    { type: "RESOLVE_IP", url: currentUrl },
                    (response) => resolve(response?.ip || "N/A")
                );
            });

            overlayText = [
                `Current URL: ${currentUrl}`,
                `IP Address: ${ip}`,
                `Source URL: ${sourceUrlValue}`,
                `M3U8 URL: ${document.getElementById("currentM3u8UrlInput").value || ""}`,
                `Captured: ${timestamp}`
            ].filter(Boolean).join("\n");

        } else if (isSocialPlatform(getCurrentPlatform())) {
            overlayText = [
                `Source Url: ${document.getElementById("currentInfringingUrlInput").value || ""}`,
                `Captured: ${timestamp}`
            ].filter(Boolean).join("\n");
        } else {
            // Fallback (no currentPage set)
            overlayText = `Captured: ${timestamp}`;
        }

        // Add text overlay to screenshot
        const finalScreenshot = await addTextOverlay(screenshotData, overlayText);
        setCapturedScreenshot(finalScreenshot);

        // Update preview
        const img = document.getElementById("screenshotPreview");
        if (img) {
            img.src = getScreenshot();
            img.style.display = "block";
        }

        console.log("📸 Screenshot refreshed");
        showSuccess("Screenshot refreshed successfully!");
    } catch (error) {
        console.error("⚠️ Screenshot failed:", error);
        showErrorMessage("Failed to refresh screenshot");
    }
}

/**
 * Clear captured screenshot and preview
 */
export const clearScreenshot = () => {
    // Clear the stored screenshot data
    setCapturedScreenshot(null);

    // Clear the preview image
    const img = document.getElementById("screenshotPreview");
    if (img) {
        img.src = "";
        img.style.display = "none";
    }

    console.log("🗑️ Screenshot cleared");
};

// ============ RECORDING ============

// In-memory state for the popup recording lifecycle.
let mseRecording = false;
let mseStatsTimer = null;
let mseAutoStopTimer = null;
let mseActionInProgress = false;

/**
 * Convert raw bytes to a short human-readable string.
 */
function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const k = 1024, s = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return (bytes / Math.pow(k, i)).toFixed(1) + ' ' + s[i];
}

/**
 * Convert seconds to a simple duration label.
 */
function formatDuration(sec) {
    sec = Math.floor(sec || 0);
    const m = Math.floor(sec / 60), s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/**
 * Update the recording info/status line in the popup.
 */
function setRecordingInfo(text, cls = '') {
    const info = document.getElementById('info');
    if (info) {
        info.textContent = text;
        info.className = cls;
        if (cls === 'error') {
            info.style.color = '#dc3545';
        } else if (cls === 'recording') {
            info.style.color = '#e03030';
        } else if (cls === 'done') {
            info.style.color = '#28a745';
        } else {
            info.style.color = '#555';
        }
    }
}

export function clearRecordingInfo() {
    setRecordingInfo('', '');
}

/**
 * Render final recording details with a delete action.
 */
function renderRecordedInfo(duration, size) {
    const info = document.getElementById('info');
    if (!info) return;

    info.className = 'done';
    info.style.color = '#28a745';
    info.style.display = 'flex';
    info.style.alignItems = 'center';
    info.style.justifyContent = 'space-between';
    info.style.gap = '8px';
    info.innerHTML = '';

    const label = document.createElement('span');
    label.textContent = `✅ Recorded ${formatDuration(duration || 0)} • ${formatBytes(size || 0)}`;

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.title = 'Delete recorded stream';
    clearBtn.textContent = '✕';
    clearBtn.style.cssText = 'border:none;background:#ac0011;color:#fff;width:18px;height:18px;line-height:18px;border-radius:50%;font-size:12px;cursor:pointer;padding:0;';
    clearBtn.onclick = () => {
        const ok = confirm('Delete this recorded stream? You will need to record again.');
        if (!ok) return;
        setCapturedVideo(null);
        setRecordingInfo('', '');
        // clear recording preview from extension UI
        const videoPreviewContainer = document.getElementById('videoPreviewContainer');
        if (videoPreviewContainer) {
            videoPreviewContainer.style.display = 'none';
        }
        showSuccess('Recorded stream deleted.', 1800);
    };

    info.appendChild(label);
    info.appendChild(clearBtn);
}

/**
 * Poll live recording stats from background and refresh the info label.
 */
async function pollRecordingStats() {
    try {
        const s = await chrome.runtime.sendMessage({ type: 'GET_STATS' });
        if (s && s.recording) {
            setRecordingInfo(`${formatDuration(s.duration)}  •  ${formatBytes(s.size)}`, 'recording');
        }
    } catch (_) { }
}

/**
 * Restore recording button state if recording is already active.
 */
export async function checkRecordingState() {
    try {
        const s = await chrome.runtime.sendMessage({ type: 'GET_STATS' });
        if (s && s.recording) {
            mseRecording = true;
            const btn = document.getElementById('recordBtn');
            if (btn) {
                btn.style.display = 'flex';
                btn.innerHTML = '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #ef4444; border-radius: 50%; display: inline-block;"></span><span class="rec-text">STOP</span>';
                btn.classList.add('recording');
                btn.disabled = false;
                if (!mseStatsTimer) {
                    mseStatsTimer = setInterval(pollRecordingStats, 1000);
                }
            }
        }
    } catch (e) {
        console.log("Not recording or couldn't fetch stats", e);
    }
}

export async function handleRecordStream() {
    if (mseActionInProgress) {
        return;
    }

    mseActionInProgress = true;
    const btn = document.getElementById('recordBtn');

    /**
     * Start capture in background and switch button to STOP state.
     */
    async function startRecordingSession() {
        btn.disabled = true;
        setRecordingInfo('Starting...', '');
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (!tab || tab.url.startsWith('chrome')) {
                setRecordingInfo('No valid video tab', 'error'); btn.disabled = false; return;
            }
            await chrome.runtime.sendMessage({ type: 'SET_TARGET_TAB', tabId: tab.id });
            const r = await chrome.runtime.sendMessage({ type: 'START_CAPTURE' });
            if (r?.error) {
                setRecordingInfo(r.error, 'error'); btn.disabled = false; return;
            }
            mseRecording = true;
            btn.innerHTML = '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #ef4444; border-radius: 50%; display: inline-block;"></span><span class="rec-text">STOP</span>';
            btn.classList.add('recording');
            btn.disabled = false;
            mseStatsTimer = setInterval(pollRecordingStats, 1000);
            mseAutoStopTimer = setTimeout(() => stopRecordingSession(true), MAX_VIDEO_DURATION * 1000);
        } catch (e) {
            setRecordingInfo('Error: ' + e.message, 'error');
            btn.disabled = false;
        }
    }

    /**
     * Stop capture, wait for finalization, then store recording metadata.
     */
    async function stopRecordingSession(auto = false) {
        if (!mseRecording) return;
        let waitTimer = null;
        clearInterval(mseStatsTimer);
        clearTimeout(mseAutoStopTimer);
        mseStatsTimer = mseAutoStopTimer = null;

        btn.disabled = true;
        btn.classList.remove('recording');
        btn.innerHTML = '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #888; border-radius: 50%; display: inline-block;"></span><span class="rec-text">Wait...</span>';
        setRecordingInfo(auto ? `Auto-stopped at ${MAX_VIDEO_DURATION}s — saving...` : 'Saving...', '');

        try {
            console.log('[MSE] STOP_CAPTURE requested from popup');
            const stopRequestStart = performance.now();
            let waitSeconds = 0;
            waitTimer = setInterval(() => {
                waitSeconds += 1;
                if (waitSeconds % 5 === 0) console.log(`[MSE] STOP_CAPTURE waiting... ${waitSeconds}s`);
                setRecordingInfo(`Saving... ${waitSeconds}s`, '');
            }, 1000);

            const stopPromise = chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' });
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('STOP_CAPTURE timed out after 120s')), 120000)
            );
            const r = await Promise.race([stopPromise, timeoutPromise]);
            const popupRoundTripMs = Math.round(performance.now() - stopRequestStart);

            if (r?.success) {
                renderRecordedInfo(r.duration, r.size);
                console.log(`[MSE] stop complete duration=${Math.floor(r.duration || 0)}s size=${r.size || 0}B chunks=${r.chunkCount || 0} popupRT=${popupRoundTripMs}ms bg=${r.backgroundTimingMs || 0}ms`);
                const targetTabResponse = await chrome.runtime.sendMessage({ type: 'GET_TARGET_TAB' });
                const targetTabId = targetTabResponse?.tabId || null;
                const targetTab = targetTabId ? await chrome.tabs.get(targetTabId).catch(() => null) : null;
                console.log('[MSE] capture finalized and ready for upload on Submit');
                setCapturedVideo({
                    recordingMode: 'streamed',
                    filename: r.filename || null,
                    mimeType: r.mimeType || null,
                    size: r.size || null,
                    duration: r.duration || null,
                    tabId: targetTabId,
                    tabUrl: targetTab?.url || null,
                    platform: 'live'
                });
            } else {
                setRecordingInfo('❌ ' + (r?.error || 'Failed'), 'error');
            }
        } catch (e) {
            console.error('[MSE] STOP_CAPTURE failed:', e);
            setRecordingInfo('Error: ' + e.message, 'error');
        } finally {
            if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
        }

        mseRecording = false;
        btn.innerHTML = '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #ef4444; border-radius: 50%; display: inline-block;"></span><span class="rec-text">REC</span>';
        btn.disabled = false;
    }

    try {
        if (mseRecording) {
            await stopRecordingSession(false);
        } else {
            await startRecordingSession();
        }
    } finally {
        mseActionInProgress = false;
    }
}
