/**
 * MSE Hook - MAIN world injection
 * Uses MediaRecorder+captureStream on the <video> element for
 * reliable combined audio+video recording.
 */
(function () {
    if (window.__MSE_HOOK__) return;
    window.__MSE_HOOK__ = true;

    let mediaRecorder = null;
    let chunks = [];
    let startTime = null;
    let totalSize = 0;
    let mimeType = 'video/webm';
    let lastRecordingBlob = null;
    let lastRecordingMeta = null;
    let lastChunkTime = null;
    let targetDurationSec = null;
    let activeDurationSec = 0;

    // Prefer MP4 first, then gracefully fall back to WebM.
    const MIME_CANDIDATES = [
        'video/mp4;codecs=avc1,mp4a.40.2', // H.264 + AAC — ideal
        'video/mp4;codecs=avc1',
        'video/mp4',
        'video/webm;codecs=h264,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm'
    ];

    for (const m of MIME_CANDIDATES) {
        if (MediaRecorder.isTypeSupported(m)) { mimeType = m; break; }
    }

    function findVideo() {
        // Find the most likely playing video element
        const videos = Array.from(document.querySelectorAll('video'));
        return videos.find(v => !v.paused && v.readyState >= 2) || videos[0] || null;
    }

    function startRecording(durationSec) {
        // Stop previous session — always start fresh when popup triggers this
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
            try { mediaRecorder.stop(); } catch (_) { }
        }

        const video = findVideo();
        if (!video) return { error: 'No video element found in this frame' };
        try {
            const stream = video.captureStream ? video.captureStream() :
                video.mozCaptureStream ? video.mozCaptureStream() : null;
            if (!stream) return { error: 'captureStream not supported' };

            chunks = [];
            totalSize = 0;
            startTime = Date.now();
            lastChunkTime = Date.now();
            targetDurationSec = durationSec || null;
            lastRecordingBlob = null;
            lastRecordingMeta = null;

            if (window.__MSE_DURATION_TIMER__) clearInterval(window.__MSE_DURATION_TIMER__);
            activeDurationSec = 0;
            window.__MSE_DURATION_TIMER__ = setInterval(() => {
                if (mediaRecorder && mediaRecorder.state === 'recording') {
                    // If no chunk received in the last 5 seconds, we are buffering
                    if (Date.now() - lastChunkTime > 5000) {
                        window.__MSE_IS_BUFFERING__ = true;
                    } else {
                        window.__MSE_IS_BUFFERING__ = false;
                        activeDurationSec += 1;
                        
                        // Exact-Length Auto-Stop
                        if (targetDurationSec && activeDurationSec >= targetDurationSec) {
                            try {
                                if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
                            } catch (_) {}
                        }
                    }
                }
            }, 1000);

            mediaRecorder = new MediaRecorder(stream, { mimeType });
            mediaRecorder.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) {
                    chunks.push(e.data);
                    totalSize += e.data.size;
                    lastChunkTime = Date.now();
                }
            };
            mediaRecorder.onerror = (e) => console.error('[MSE] MediaRecorder error:', e);
            mediaRecorder.start(1000); // chunk every 1s

            console.log('[MSE] Recording started, mime:', mimeType);
            return { success: true, mimeType };
        } catch (e) {
            console.error('[MSE] Start failed:', e);
            return { error: e.message };
        }
    }

    // No auto-start — recording begins only when popup explicitly calls __MSE_START__

    function stopRecording() {
        return new Promise((resolve) => {
            if (!mediaRecorder || mediaRecorder.state === 'inactive') {
                resolve({ chunks: 0, size: 0 });
                return;
            }

            // If paused (stall), resume first — Chrome may never fire onstop on a paused recorder.
            if (mediaRecorder.state === 'paused') {
                try { mediaRecorder.resume(); } catch (_) { }
            }

            // Safety net: force resolve if onstop never fires
            const safetyTimer = setTimeout(() => {
                console.warn('[MSE] Stop safety timer hit');
                resolve({ chunks: chunks.length, size: totalSize });
            }, 10000);

            mediaRecorder.onstop = () => {
                clearTimeout(safetyTimer);
                resolve({ chunks: chunks.length, size: totalSize });
            };

            mediaRecorder.stop();
        });
    }

    // Called by popup.js via executeScript to finalize recording.
    // Returns metadata only; recording bytes stay in page memory for streamed upload.
    window.__MSE_EXTRACT_RECORDING__ = async function () {
        console.log('[MSE][HOOK] stop requested');
        const extractStart = performance.now();
        const timingsMs = {
            stopRecorderMs: 0,
            buildBlobMs: 0,
            blobToBase64Ms: 0,
            totalExtractMs: 0
        };
        const dur = startTime ? (Date.now() - startTime) / 1000 : 0;
        const stopStart = performance.now();
        await stopRecording();
        timingsMs.stopRecorderMs = Math.round(performance.now() - stopStart);
        if (chunks.length === 0) {
            console.warn('[MSE][HOOK] no chunks available while stopping');
            timingsMs.totalExtractMs = Math.round(performance.now() - extractStart);
            return { error: 'No recording data', timingsMs };
        }

        const blobStart = performance.now();
        const blob = new Blob(chunks, { type: mimeType });
        timingsMs.buildBlobMs = Math.round(performance.now() - blobStart);
        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
        const filename = 'recording_' + Date.now() + '.' + ext;

        // Free the raw chunks array immediately — the Blob already holds the data.
        // This halves peak memory usage at stop-time (chunks + blob → blob only).
        chunks = [];

        // Keep the finalized blob in page memory. Large recordings are uploaded
        // in slices from background to avoid Chrome runtime message size limits.
        lastRecordingBlob = blob;

        // Send preview URL to the extension UI so it can render inline.
        try {
            const previewUrl = URL.createObjectURL(blob);
            console.log('[MSE][HOOK] Sending preview to popup');
            window.postMessage({ type: '__MSE_PREVIEW_READY__', previewUrl, filename }, '*');
        } catch (err) {
            console.error('[MSE][HOOK] Failed to prepare preview:', err);
        }

        lastRecordingMeta = {
            success: true,
            filename,
            size: blob.size,
            mimeType,
            duration: Math.round(dur),
            chunkCount: blob.size  // chunks[] already freed; size is the meaningful metric
        };
        timingsMs.totalExtractMs = Math.round(performance.now() - extractStart);
        console.log(
            `[MSE][HOOK] finalized duration=${Math.round(dur)}s size=${blob.size}B total=${timingsMs.totalExtractMs}ms`
        );

        return {
            ...lastRecordingMeta,
            recordingReady: true,
            timingsMs
        };
    };

    // Returns metadata for the last finalized recording kept in page memory.
    window.__MSE_GET_RECORDING_META__ = function () {
        if (!lastRecordingBlob || !lastRecordingMeta) return null;
        return {
            ...lastRecordingMeta,
            size: lastRecordingBlob.size,
            mimeType: lastRecordingBlob.type || lastRecordingMeta.mimeType,
            recordingReady: true
        };
    };

    // Reads a recording slice and returns it as a data URL for transfer.
    window.__MSE_READ_RECORDING_SLICE_BASE64__ = async function (start, end) {
        if (!lastRecordingBlob) return null;
        const slice = lastRecordingBlob.slice(start, end);
        return await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(slice);
            reader.onloadend = () => resolve(reader.result);
            reader.onerror = () => reject({ error: 'Failed to read recording slice' });
        });
    };

    // Frees memory after successful upload or cancellation.
    window.__MSE_CLEAR_RECORDING_BUFFER__ = function () {
        lastRecordingBlob = null;
        lastRecordingMeta = null;
        return { success: true };
    };

    // postMessage bridge for content.js
    window.addEventListener('message', function (e) {
        if (e.source !== window || !e.data || !e.data.type) return;
        const { type, id, payload } = e.data;
        const respond = (result) => window.postMessage({ type: '__MSE_RESULT__', id, result }, '*');

        if (type === '__MSE_START__') {
            respond(startRecording(payload?.durationSec));
        } else if (type === '__MSE_STATS__') {
            respond({
                segments: chunks.length, size: totalSize, 
                duration: window.__MSE_DURATION_TIMER__ ? activeDurationSec : 0,
                recording: !!(mediaRecorder && mediaRecorder.state === 'recording'),
                buffering: !!window.__MSE_IS_BUFFERING__,
                meta: window.__MSE_GET_RECORDING_META__()
            });
        } else if (type === '__MSE_STOP__') {
            respond({ stopping: true });
        }
    });

    console.log('[MSE] Hook installed (MediaRecorder mode), mimeType:', mimeType);
})();
