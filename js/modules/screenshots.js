// ─────────────────────────────────────────────────────────────────────────────
// screenshots.js
//
// Screenshot capture for the popup: take a screenshot of the visible tab,
// stamp it with a text overlay (URL, IP, timestamp), and show it in the preview.
//
// Split out from capture.js which originally handled BOTH screenshots and
// multi-stream recording — two unrelated concerns in one 760-line file.
// ─────────────────────────────────────────────────────────────────────────────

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
