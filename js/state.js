// js/state.js
// Mutable runtime state for the extension.
//
// Separated from config.js (constants) so the dependency graph is honest:
//   - modules that need CONSTANTS  → import from config.js
//   - modules that need STATE      → import from state.js (this file)
//   - modules that need PLATFORM helpers → import from platforms.js
//
// Previously all three lived in config.js, making it a god-module that
// 12+ files depended on for unrelated reasons.

// ── Platform ──
let currentPlatform = "vod";  // default page

// ── Toggle ──
let istoggled = false;  // Toggle state for reporting one/all URLs

// ── User ──
let userId = null;  // Current user ID from login
let userName = null; // Current user Name from login

// ── Screenshot ──
let capturedScreenshotBase64 = null;  // Base64 encoded screenshot

// ── Multi-stream video registry ──────────────────────────────────────────────
// Each entry:  tabId → { tabId, tabUrl, tabTitle, filename, mimeType, size,
//                        duration, recordingMode, platform }
const _capturedVideos = new Map();

// ── Getters / Setters ────────────────────────────────────────────────────────

export const getCurrentPlatform = () => currentPlatform;
export const setCurrentPlatform = (p) => { currentPlatform = p; };

export const isToggled = () => istoggled;
export const setToggled = (val) => { istoggled = val; };

export const setUserId = (id) => { userId = id; };
export const getUserId = () => userId;

export const setUserName = (name) => { userName = name; };
export const getUserName = () => userName;

export const setCapturedScreenshot = (val) => { capturedScreenshotBase64 = val; };
export const getScreenshot = () => capturedScreenshotBase64;

/**
 * Set (or clear) the captured video for a specific tab.
 * Pass null as value to remove the entry.
 */
export const setCapturedVideo = (tabId, val) => {
    if (val === null || val === undefined) {
        _capturedVideos.delete(tabId);
    } else {
        _capturedVideos.set(tabId, { ...val, tabId });
    }
};

/** Get the captured video for a specific tab (or null if not found). */
export const getCapturedVideo = (tabId) => _capturedVideos.get(tabId) ?? null;

/** Return all captured videos as an array (in insertion order). */
export const getAllCapturedVideos = () => [..._capturedVideos.values()];
