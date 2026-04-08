/**
 * Configuration - Essential constants and settings
 * 
 * Contains only the configurations actually used in the codebase
 */


// **
//  * Application Constants
//  * 
//  * Centralized location for all configuration values, magic numbers,
//  * and constant strings used throughout the extension.
//  */


export let currentPlatform = "vod"  //default page
export let istoggled = false; // Toggle state for reporting one/all URLs
export let userId = null;  // Current user ID from login
export let capturedScreenshotBase64 = null; // Base64 encoded screenshot captured from content script

// ── Multi-stream video registry ──────────────────────────────────────────────
// Each entry:  tabId → { tabId, tabUrl, tabTitle, filename, mimeType, size,
//                        duration, recordingMode, platform }
const _capturedVideos = new Map();
export const API_ENDPOINT = '172.168.1.64';
export const CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_DURATION = 480; // seconds

// Helper Functions for State Management
export const isSocialPlatform = (p) => [PLATFORMS.YOUTUBE, PLATFORMS.FACEBOOK, PLATFORMS.INSTAGRAM, PLATFORMS.TWITTER].includes(p);
export const isSportsPlatform = (p) => [PLATFORMS.LIVE, PLATFORMS.VOD].includes(p);
export const getCurrentPlatform = () => currentPlatform;
export const setCurrentPlatform = (p) => { currentPlatform = p; };
export const isToggled = () => istoggled;
export const setToggled = (val) => { istoggled = val; };
export const setUserId = (id) => { userId = id; };
export const getUserId = () => userId;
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

/** Clear all captured video entries (e.g. after successful batch submit). */
export const clearAllCapturedVideos = () => _capturedVideos.clear();

/** How many streams currently have a captured video ready. */
export const getCapturedVideoCount = () => _capturedVideos.size;
export const indentifyCurrentPage = (p) => {
    if (p.includes("youtube.com")) {
        return PLATFORMS.YOUTUBE;
    } else if (p.includes("facebook.com")) {
        return PLATFORMS.FACEBOOK;
    } else if (p.includes("instagram.com")) {
        return PLATFORMS.INSTAGRAM;
    } else if (p.includes("twitter.com")) {
        return PLATFORMS.TWITTER;
    } else {
        return PLATFORMS.VOD;
    }
};

// const searchengineId = "3A3099FC-D46F-11ED-9B5B-00155DE3E4A5"; // Fixed search engine ID for this extensioN

// ============ PLATFORMS ============

export const PLATFORMS = {
    YOUTUBE: 'youtube',
    INSTAGRAM: 'instagram',
    FACEBOOK: 'facebook',
    TWITTER: 'twitter',
    VOD: 'vod',
    LIVE: 'live'
};

export const SOCIAL_PLATFORMS = [
    PLATFORMS.YOUTUBE,
    PLATFORMS.INSTAGRAM,
    PLATFORMS.FACEBOOK,
    PLATFORMS.TWITTER
];

export const SPORTS_PLATFORMS = [
    PLATFORMS.VOD,
    PLATFORMS.LIVE
];

export const ELEMENT_IDS = {
    SEND_TO_MEDIASCAN: "sendToMediaScan",
    PART1: "part1",
    PART2: "part2",
    CURRENT_INFRINGING_URL: "currentInfringingUrlInput",
    CURRENT_M3U8_URL: "currentM3u8UrlInput",
    SCREENSHOT_SECTION: "screenshotSection",
    SOURCE_URL_CONTAINER: "sourceUrlContainer",
    M3U8_URL_CONTAINER: "m3u8UrlContainer",
    GET_URLS_BTN: "getUrlsBtn",
    CLEAR_CURRENT_URL_BTN: "clearCurrentUrlBtn",
    ADD_SOURCE_URL_BTN: "addSourceUrlBtn",
    EXTRA_SOURCE_URL_CONTAINER: "extraSourceUrlContainer",
    EXTRA_SOURCE_URL_INPUT: "extraSourceUrlsInput"
};


// Required form fields for validation
export const REQUIRED_FORM_FIELDS_FOR_SPORTS = [
    'userId', 'clientId', 'assetId', 'tvChannelId', 'countryId',
    'searchEngineId', 'audioLanguageId', 'infringementId', 'clientShare',
    'infringingUrl', 'sourceUrl', 'keyword'
];
export const REQUIRED_FORM_FIELDS_FOR_SOCIALMEDIA = [
    'userId', 'clientId', 'assetId', 'countryId',
    'audioLanguageId', 'infringementId', 'clientShare',
    'keyword'
];

// Invalid source URL values that should trigger validation errors
export const INVALID_SOURCE_URL_VALUES = [
    "No iframe URLs found",
    "Loading..."
];

// Dropdown types used throughout the application
export const DROPDOWN_TYPES = {
    CLIENT: 'client',           // Client selection dropdown
    ASSET: 'asset',             // Asset selection dropdown
    TV_CHANNELS: 'tvChannel', // TV channels dropdown
    SEARCH_ENGINE: 'searchEngine',
    COUNTRY: 'country',         // Country selection dropdown
    AUDIO_LANGUAGE: 'audioLanguage',       // Language selection dropdown
    WEBSITE_LANGUAGE: 'websiteLanguage',
    INFRINGEMENT: 'infringement', // Infringement type dropdown
    CLIENT_SHARE: 'clientShare', // Client share (Yes/No) dropdown
    PRINT_QUALITY: 'qualityOfPrint',
    SUBTITLE_LANGUAGE: 'subtitleLanguage'
};

// // DOM element IDs used in dropdown functionality
// export const ELEMENT_IDS = {
//   MARK_DEFAULT_BTN: 'markDefaultBtn',   // Mark default button
//   DELETE_DEFAULT_BTN: 'deleteDefaultBtn' // Delete default button
// };

// CSS class names used for dropdown styling and state management
export const CSS_CLASSES = {
    DROPDOWN_ITEM: 'dropdown-item',  // Individual dropdown option
    LABEL_UP: 'label-up',            // Label in "up" position
    SHOW: 'show',                    // Show dropdown content
    UP: 'up',                        // Dropdown caret up position
    HAS_VALUE: 'has-value',          // Input has a value
    EMPTY: 'empty'                   // Input is empty
};

// Success messages for dropdown operations
export const SUCCESS_MESSAGES = {
    DEFAULTS_SAVED: 'Defaults saved successfully!',   // When defaults are saved
    DEFAULTS_DELETED: 'Defaults deleted successfully!' // When defaults are deleted
};

// UI messaging labels and button states
export const UI_MESSAGES = {
    SUBMIT_ALL: "Send all to Mediascan",
    SUBMIT_CAPTURE: "Send to Mediascan",
    UPLOAD_ONE: "Upload one",
    UPLOAD_ALL: "Upload all",
    SUBMIT_SINGLE: "Submit Single",
    CHECKING_LOGIN: "Checking login..."
};

// Error states
export const ERROR_MESSAGES = {
    NOT_LOGGED_IN: "User not logged in"
};

// IndexedDB core config
export const DB_CONFIG = {
    NAME: "AllUrlsAutomationDB",
    VERSION: 5
};
