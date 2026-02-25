/**
 * MSE Hook - MAIN world injection
 * Uses MediaRecorder+captureStream on the <video> element for
 * reliable combined audio+video recording. Auto-starts on play.
 */
(function () {
    if (window.__MSE_HOOK__) return;
    window.__MSE_HOOK__ = true;

    let mediaRecorder = null;
    let chunks = [];
    let startTime = null;
    let totalSize = 0;
    let mimeType = 'video/webm';

    // Pick best supported mime type
    // Try MP4 first (Chrome 130+ supports it natively), then fall back to WebM
    const MIME_CANDIDATES = [
        'video/mp4;codecs=avc1,mp4a.40.2', // H.264 + AAC — ideal
        'video/mp4;codecs=avc1',
        'video/mp4',
        'video/webm;codecs=h264,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
    ];
    for (const m of MIME_CANDIDATES) {
        if (MediaRecorder.isTypeSupported(m)) { mimeType = m; break; }
    }

    function findVideo() {
        // Find the most likely playing video element
        const videos = Array.from(document.querySelectorAll('video'));
        return videos.find(v => !v.paused && v.readyState >= 2) || videos[0] || null;
    }

    function startRecording() {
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

            mediaRecorder = new MediaRecorder(stream, { mimeType });
            mediaRecorder.ondataavailable = (e) => {
                if (e.data && e.data.size > 0) {
                    chunks.push(e.data);
                    totalSize += e.data.size;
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
            mediaRecorder.onstop = () => resolve({ chunks: chunks.length, size: totalSize });
            mediaRecorder.stop();
        });
    }

    // Called by bg.js via executeScript to get recording data
    window.__MSE_TRIGGER_DOWNLOAD__ = async function () {
        const dur = startTime ? (Date.now() - startTime) / 1000 : 0;
        const result = await stopRecording();
        if (chunks.length === 0) return { error: 'No recording data' };

        const blob = new Blob(chunks, { type: mimeType });
        const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
        const filename = 'recording_' + Date.now() + '.' + ext;

        // Convert blob to base64 to send back to background safely
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(blob);
            reader.onloadend = () => {
                const base64data = reader.result;
                resolve({ success: true, filename, size: blob.size, mimeType, base64data, duration: dur });
            }
            reader.onerror = () => {
                reject({ error: 'Failed to read blob' });
            }
        });
    };

    // postMessage bridge for content.js
    window.addEventListener('message', function (e) {
        if (e.source !== window || !e.data || !e.data.type) return;
        const { type, id } = e.data;
        const respond = (result) => window.postMessage({ type: '__MSE_RESULT__', id, result }, '*');

        if (type === '__MSE_START__') {
            respond(startRecording());
        } else if (type === '__MSE_STATS__') {
            const dur = startTime ? (Date.now() - startTime) / 1000 : 0;
            respond({
                segments: chunks.length, size: totalSize, duration: dur,
                recording: !!(mediaRecorder && mediaRecorder.state === 'recording')
            });
        } else if (type === '__MSE_STOP__') {
            respond({ stopping: true });
        }
    });

    console.log('[MSE] Hook installed (MediaRecorder mode), mimeType:', mimeType);
})();
