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
    setCapturedScreenshot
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
