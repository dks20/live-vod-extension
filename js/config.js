/**
 * Configuration - Essential constants and settings
 *
 * This file contains ONLY immutable constants. Mutable runtime state lives
 * in js/state.js and platform helpers live in js/platforms.js.
 *
 * Centralized location for all configuration values, magic numbers,
 * and constant strings used throughout the extension.
 */

// ── Backend / Upload ──
export const API_ENDPOINT = '172.168.1.64';
export const CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB
export const MAX_VIDEO_DURATION = 480; // seconds
export const MAX_URLS_LIMIT = 500; // Hard limit on the number of URLs in the queue/database at any time

// ── DOM Element IDs ──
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

// ── Validation ──
// Invalid source URL values that should trigger validation errors
export const INVALID_SOURCE_URL_VALUES = [
    "No iframe URLs found",
    "Loading..."
];

// ── Dropdown Types ──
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

// ── CSS Classes ──
export const CSS_CLASSES = {
    DROPDOWN_ITEM: 'dropdown-item',  // Individual dropdown option
    LABEL_UP: 'label-up',            // Label in "up" position
    SHOW: 'show',                    // Show dropdown content
    UP: 'up',                        // Dropdown caret up position
    HAS_VALUE: 'has-value',          // Input has a value
    EMPTY: 'empty'                   // Input is empty
};

// ── Messages ──
export const SUCCESS_MESSAGES = {
    DEFAULTS_SAVED: 'Defaults saved successfully!',
    DEFAULTS_DELETED: 'Defaults deleted successfully!'
};

export const UI_MESSAGES = {
    SUBMIT_ALL: "Send all to Mediascan",
    SUBMIT_CAPTURE: "Send to Mediascan",
    UPLOAD_ONE: "Upload one",
    UPLOAD_ALL: "Upload all",
    SUBMIT_SINGLE: "Submit Single",
    CHECKING_LOGIN: "Checking login..."
};

export const ERROR_MESSAGES = {
    NOT_LOGGED_IN: "User not logged in"
};

// ── IndexedDB ──
export const DB_CONFIG = {
    NAME: "AllUrlsAutomationDB",
    VERSION: 9
};
