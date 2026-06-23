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
import {
    PLATFORMS,
    SOCIAL_PLATFORMS,
    SPORTS_PLATFORMS,
    MARKETPLACE_PLATFORMS,
    REQUIRED_FORM_FIELDS_FOR_SPORTS,
    REQUIRED_FORM_FIELDS_FOR_SOCIALMEDIA,
    isSocialPlatform,
    isSportsPlatform,
    isMarketplacePlatform,
    getPlatformConfig,
    PLATFORM_REGISTRY,
    identifyPlatformFromUrl,
    identifyPlatformFromUrl as indentifyCurrentPage // Aliased to maintain backwards compatibility
} from './platforms.js';

export {
    PLATFORMS,
    SOCIAL_PLATFORMS,
    SPORTS_PLATFORMS,
    MARKETPLACE_PLATFORMS,
    REQUIRED_FORM_FIELDS_FOR_SPORTS,
    REQUIRED_FORM_FIELDS_FOR_SOCIALMEDIA,
    isSocialPlatform,
    isSportsPlatform,
    isMarketplacePlatform,
    getPlatformConfig,
    PLATFORM_REGISTRY,
    identifyPlatformFromUrl,
    indentifyCurrentPage
};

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

export const ELEMENT_IDS = {
    SEND_TO_MEDIASCAN: "sendToMediaScan",
    // Section wrappers
    URL_CAPTURE_SECTION: "url-capture-section",  // Sports: Get URLs + infringing/source/m3u8 inputs
    FORM_SECTION: "form-section",                 // Dropdowns + text fields + submit
    // Specific inputs
    CURRENT_INFRINGING_URL: "currentInfringingUrlInput",
    CURRENT_M3U8_URL: "currentM3u8UrlInput",
    SCREENSHOT_SECTION: "screenshotSection",
    SOURCE_URL_CONTAINER: "sourceUrlContainer",
    M3U8_URL_CONTAINER: "m3u8UrlContainer",
    REFRESH_URLS_BTN: "refreshUrlsBtn",
    CLEAR_CURRENT_URL_BTN: "clearCurrentUrlBtn",
    ADD_SOURCE_URL_BTN: "addSourceUrlBtn",
    EXTRA_SOURCE_URL_CONTAINER: "extraSourceUrlContainer",
    EXTRA_SOURCE_URL_INPUT: "extraSourceUrlsInput"
};


// Invalid source URL values that should trigger validation errors
export const INVALID_SOURCE_URL_VALUES = [
    "No iframe URLs found",
    "Loading..."
];

// Dropdown types used throughout the application
export const DROPDOWN_TYPES = {
    CLIENT: 'client',             // Client selection dropdown
    ASSET: 'asset',               // Asset selection dropdown
    TV_CHANNELS: 'tvChannel',     // TV channels dropdown
    SEARCH_ENGINE: 'searchEngine',
    COUNTRY: 'country',           // Reporting country (Social / Sports)
    SELLER_COUNTRY: 'sellerCountry', // Seller's country (Marketplace only)
    AUDIO_LANGUAGE: 'audioLanguage',
    WEBSITE_LANGUAGE: 'websiteLanguage',
    INFRINGEMENT: 'infringement',
    CLIENT_SHARE: 'clientShare',
    PRINT_QUALITY: 'qualityOfPrint',
    SUBTITLE_LANGUAGE: 'subtitleLanguage'
};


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
    VERSION: 9
};
