// screenshots.js — Popup-side screenshot capture: take the visible tab, stamp a
// text overlay (URL, IP, timestamp) onto it, and show it in the popup preview.

import {
    displayLoadingErrorMessage as showErrorMessage,
    displaySuccessMessage as showSuccess,
    addTextOverlay
} from '../utils/ui.js';
import { isSportsPlatform, isSocialPlatform, isMarketplacePlatform } from '../platforms.js';
import {
    getCurrentPlatform,
    getScreenshot,
    setCapturedScreenshot
} from '../state.js';

// Current time in UTC as a readable string e.g. "Thu, 02 Apr 2026 11:30:00 GMT (UTC)".
export function getSystemTimeUTC() {
    return new Date().toUTCString() + " (UTC)";
}

// Capture the visible tab. Retries up to maxRetries times — handles cases where
// the tab is still loading or temporarily unavailable.
export async function captureScreenshotWithRetry(maxRetries = 5, delayMs = 1000) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            return await chrome.tabs.captureVisibleTab();
        } catch (error) {
            console.error(`Screenshot attempt ${attempt} failed:`, error);
            if (attempt >= maxRetries) throw new Error("Failed to capture screenshot after multiple attempts");
            await new Promise(resolve => setTimeout(resolve, delayMs));
        }
    }
}

// Take a screenshot and stamp a platform-specific text overlay onto it:
//   - Sports:  current URL, IP address, source URL, M3U8 URL, timestamp
//   - Social:  source URL, timestamp
//   - Marketplace: listing URL, timestamp
//   - Other:   timestamp only
// The final image is stored in shared state and shown in the popup preview.
export async function refreshScreenshot() {
    try {
        const screenshotData = await captureScreenshotWithRetry();
        const timestamp = getSystemTimeUTC();
        let overlayText = "";

        if (!screenshotData) {
            console.warn("No screenshot data captured.");
            showErrorMessage("Failed to capture screenshot");
            return;
        }

        if (isSportsPlatform(getCurrentPlatform())) {
            // Sports: include URL, IP, source URL, M3U8 stream URL.
            const sourceUrlValue = document.getElementById("currentSourceUrlInput")?.value || "";
            const currentUrl = document.getElementById("currentInfringingUrlInput")?.value || "";
            // Ask the background service worker to resolve the IP of the infringing URL.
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
            overlayText = [
                `Source Url: ${document.getElementById("currentInfringingUrlInput")?.value || ""}`,
                `Captured: ${timestamp}`
            ].filter(Boolean).join("\n");
        } else if (isMarketplacePlatform(getCurrentPlatform())) {
            overlayText = [
                `Listing Url: ${document.getElementById("currentInfringingUrlInput")?.value || ""}`,
                `Captured: ${timestamp}`
            ].filter(Boolean).join("\n");
        } else {
            overlayText = `Captured: ${timestamp}`;
        }

        // Burn the text into the screenshot image and store it.
        const finalScreenshot = await addTextOverlay(screenshotData, overlayText);
        setCapturedScreenshot(finalScreenshot);

        // Update the <img> preview element in the popup.
        const img = document.getElementById("screenshotPreview");
        if (img) { img.src = getScreenshot(); img.style.display = "block"; }

        showSuccess("Screenshot refreshed successfully!");
    } catch (error) {
        console.error("Screenshot failed:", error);
        showErrorMessage("Failed to refresh screenshot");
    }
}

// Clear the saved screenshot and hide the preview image in the popup.
export const clearScreenshot = () => {
    setCapturedScreenshot(null);
    const img = document.getElementById("screenshotPreview");
    if (img) { img.src = ""; img.style.display = "none"; }
};
