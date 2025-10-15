// content.tracker.js - Probe helper for attributing -1 tabId network requests
// Responds to background with whether a URL likely belongs to this tab

// Optional: keep a small set of seen media URLs if you also instrument page-level fetch/XHR/Hls
const seenMedia = new Set();

function pageOrIframeMatchesInitiator(initiator) {
    try {
        if (typeof initiator === 'string' && initiator) {
            if (window.location.href.startsWith(initiator)) return true;
            const frames = document.getElementsByTagName('iframe');
            for (const f of frames) {
                if (f.src && f.src.startsWith(initiator)) return true;
            }
        }
    } catch (_) { /* ignore */ }
    return false;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.command) return;
    if (message.command === 'probeMediaUrl') {
        const { url, initiator } = message;
        let match = false;
        if (url && seenMedia.has(url)) match = true;
        if (!match && initiator) match = pageOrIframeMatchesInitiator(initiator);
        sendResponse({ match });
    }
    // return true only if planning async sendResponse
});


