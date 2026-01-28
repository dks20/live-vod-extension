/**
 * Application Constants
 * 
 * Centralized location for all configuration values, magic numbers,
 * and constant strings used throughout the extension.
 */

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

// ============ RETRY & TIMING ============

export const RETRY_CONFIG = {
    MAX_RETRIES: 5,
    DELAY_MS: 1000,
    SCREENSHOT_RETRY_DELAY: 1000
};

export const TIMEOUTS = {
    SUCCESS_MESSAGE: 2000,
    ERROR_MESSAGE: 3000,
    LOADING_MESSAGE: 5000,
    DEBOUNCE_SEARCH: 300,
    DEBOUNCE_MUTATION: 500
};

// ============ WORD LIMITS ============

export const WORD_LIMITS = {
    KEYWORD: 50,
    NOTE: 50,
    SEASON: 50,
    EPISODE: 50
};

// ============ STORAGE LIMITS ============

export const STORAGE_LIMITS = {
    MAX_URLS_PER_PLATFORM: 100,
    CACHE_EXPIRY_HOURS: 24
};

// ============ URL PATTERNS ============

export const URL_PATTERNS = {
    YOUTUBE: /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/g,
    INSTAGRAM: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:[^\/]+\/)?(?:p|reel)\/([A-Za-z0-9_-]+)/g,
    FACEBOOK: /https?:\/\/(?:www\.)?facebook\.com\/(?:[^\/?#]+\/)?(?:reel|videos)\/(\d+)\/?/g,
    TWITTER: /(?:https?:\/\/)?(?:www\.)?(?:twitter|x)\.com\/[^\/?#]+\/status\/(\d+)/g,
    MEDIA: /https?:\/\/.*(?:\.(m3u8|ts|flv|mp4)|[\/=](m3u8|ts|flv|mp4)(?:[\/\&?]|$))/i
};

// ============ INVALID VALUES ============

export const INVALID_VALUES = {
    SOURCE_URL: [
        "No iframe URLs found",
        "Loading...",
        "Not Found"
    ]
};

// ============ UI MESSAGES ============

export const UI_MESSAGES = {
    // Success messages
    LOGIN_SUCCESS: "You Logged in successfully!",
    DEFAULTS_SAVED: "Defaults saved successfully!",
    DEFAULTS_DELETED: "Defaults deleted successfully!",
    URLS_CLEARED: "Cleared current URL data successfully!",
    URLS_CHECKED: "All URLs checked successfully!",

    // Loading messages
    CHECKING_LOGIN: "Checking login status...",
    LOADING_DATA: "Loading data...",
    PROCESSING: "Processing...",

    // Button text
    SUBMIT_SINGLE: "Send to Mediascan",
    SUBMIT_ALL: "Send all to Mediascan",
    SUBMIT_CAPTURE: "Start Screenshot Capturing",

    // Toggle labels
    UPLOAD_ONE: "Upload one",
    UPLOAD_ALL: "Upload all",
    PLATFORM_VOD: "VOD",
    PLATFORM_LIVE: "LIVE"
};

// ============ ERROR MESSAGES ============

export const ERROR_MESSAGES = {
    // Authentication
    NOT_LOGGED_IN: "❌ Please login to Mediascan first!",
    LOGIN_FAILED: "❌ Unable to connect to Mediascan. Please check your internet connection.",

    // Validation
    MISSING_FIELD: "Please fill the field: {field}",
    INVALID_SOURCE_URL: "Source URL is invalid. Please ensure valid iframe URLs are found on the page.",
    INVALID_URL_FORMAT: "Invalid URL format. Please check the format.",

    // Network
    NETWORK_ERROR: "Network error. Please try again.",
    UPLOAD_FAILED: "Upload failed. Please try again.",

    // Data
    NO_URLS_FOUND: "No URLs saved yet.",
    NO_PENDING_URLS: "No pending URLs.",
    NO_FAILED_URLS: "No failed URLs to export.",

    // Screenshot
    SCREENSHOT_FAILED: "Failed to capture screenshot after multiple attempts",

    // Platform
    UNSUPPORTED_PLATFORM: "Unsupported platform: {platform}",
    NO_VALID_URLS: "No valid {platform} URLs found in pasted text.",

    // General
    GENERIC_ERROR: "Something went wrong. Please try again.",
    INITIALIZATION_FAILED: "Failed to initialize popup. Please refresh and try again."
};

// ============ CSS CLASSES ============

export const CSS_CLASSES = {
    DROPDOWN_ITEM: 'dropdown-item',
    LABEL_UP: 'label-up',
    SHOW: 'show',
    UP: 'up',
    HAS_VALUE: 'has-value',
    EMPTY: 'empty',
    ALERT_PRIMARY: 'alert-primary',
    ALERT_DANGER: 'alert-danger'
};

// ============ ELEMENT IDS ============

export const ELEMENT_IDS = {
    // Containers
    PART1: 'part1',
    PART2: 'part2',
    ERROR_CONTAINER: 'error-container',
    LOADING_CONTAINER: 'loading-container',
    YOUTUBE_SECTION: 'youtube-section',
    SCREENSHOT_SECTION: 'screenshotSection',

    // Buttons
    GET_URLS_BTN: 'getUrlsBtn',
    SEND_TO_MEDIASCAN: 'sendToMediaScan',
    CLEAR_URL_BTN: 'clearCurrentUrlBtn',
    CHECK_AVAILABILITY_BTN: 'checkAvailabilityBtn',
    MARK_DEFAULT_BTN: 'markDefaultBtn',
    DELETE_DEFAULT_BTN: 'deleteDefaultBtn',

    // Inputs
    CURRENT_INFRINGING_URL: 'currentInfringingUrlInput',
    CURRENT_SOURCE_URL: 'currentSourceUrlInput',
    CURRENT_M3U8_URL: 'currentM3u8UrlInput',
    KEYWORD_INPUT: 'keywordInput',

    // Toggles
    UPLOAD_TOGGLE: 'uploadToggle',
    LIVE_VOD_TOGGLE: 'liveVodToggle',

    // Lists
    YOUTUBE_URL_LIST: 'youtube-url-list'
};

// ============ DROPDOWN TYPES ============

export const DROPDOWN_TYPES = {
    CLIENT: 'client',
    ASSET: 'asset',
    TV_CHANNELS: 'tvChannels',
    SEARCH_ENGINE: 'searchEngine',
    COUNTRY: 'country',
    AUDIO_LANGUAGE: 'audioLanguage',
    WEBSITE_LANGUAGE: 'websiteLanguage',
    INFRINGEMENT: 'infringement',
    CLIENT_SHARE: 'clientShare',
    PRINT_QUALITY: 'qualityOfPrint',
    SUBTITLE_LANGUAGE: 'subtitleLanguage'
};

// ============ REQUIRED FIELDS ============

export const REQUIRED_FIELDS = {
    SPORTS: [
        'userId', 'clientId', 'assetId', 'tvChannelId', 'countryId',
        'searchEngineId', 'audioLanguageId', 'infringementId', 'clientShare',
        'infringingUrl', 'sourceUrl', 'keyword'
    ],
    SOCIAL_MEDIA: [
        'userId', 'clientId', 'assetId', 'countryId',
        'audioLanguageId', 'infringementId', 'clientShare',
        'keyword'
    ]
};

// ============ INDEXEDDB CONFIG ============

export const DB_CONFIG = {
    NAME: 'AllUrlsAutomationDB',
    VERSION: 5,
    PLATFORMS: ['youtube', 'instagram', 'twitter', 'facebook']
};

// ============ API CONFIG ============

export const API_CONFIG = {
    ENDPOINT: '172.168.1.64',
    TIMEOUT: 30000
};

// ============ HELPER FUNCTIONS ============

/**
 * Check if platform is a social media platform
 */
export function isSocialPlatform(platform) {
    return SOCIAL_PLATFORMS.includes(platform);
}

/**
 * Check if platform is a sports platform
 */
export function isSportsPlatform(platform) {
    return SPORTS_PLATFORMS.includes(platform);
}

/**
 * Get required fields for a platform
 */
export function getRequiredFields(platform) {
    return isSocialPlatform(platform)
        ? REQUIRED_FIELDS.SOCIAL_MEDIA
        : REQUIRED_FIELDS.SPORTS;
}

/**
 * Format error message with parameters
 */
export function formatErrorMessage(template, params = {}) {
    return template.replace(/\{(\w+)\}/g, (match, key) => params[key] || match);
}

console.log("✅ Constants module loaded");
