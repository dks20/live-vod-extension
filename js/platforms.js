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

/**
 * The Central Platform Registry
 * To add a new platform, simply add a block here.
 */
export const PLATFORM_REGISTRY = {
    youtube: {
        id: 'youtube',
        category: 'social',
        urlRegex: /^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\/.*$/,

        // Extraction and normalization rules for pasted text
        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/g,
        normalizeUrlMatch: (m) => {
            const fullMatch = m[0];
            const videoId = m[1];
            if (fullMatch.includes('/shorts/')) {
                return `https://www.youtube.com/shorts/${videoId}/`;
            }
            let base = `https://www.youtube.com/watch?v=${videoId}`;
            return base.endsWith("/") ? base : base + "/";
        },

        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'countryId', 'audioLanguageId', 'infringementId', 'clientShare', 'keyword'],
        hiddenFields: ['searchEngine']
    },
    facebook: {
        id: 'facebook',
        category: 'social',
        urlRegex: /^https?:\/\/(www\.)?(facebook\.com|fb\.watch)\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?facebook\.com\/(?:(?:[^\/?#]+\/)?(?:reel|videos)\/(\d+)|watch\/?\?(?:.*&)?v=(\d+))/g,
        normalizeUrlMatch: (m) => {
            const full = m[0];
            return full.endsWith("/") ? full : full + "/";
        },

        supportsAutoScreenshot: true,
        // Facebook explicitly requires qualityOfPrintId
        requiredFields: ['userId', 'clientId', 'assetId', 'countryId', 'audioLanguageId', 'infringementId', 'clientShare', 'keyword', 'qualityOfPrintId'],
        hiddenFields: ['searchEngine']
    },
    instagram: {
        id: 'instagram',
        category: 'social',
        urlRegex: /^https?:\/\/(www\.)?instagram\.com\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:[^\/]+\/)?(?:p|reel)\/([A-Za-z0-9_-]+)/g,
        normalizeUrlMatch: (m) => {
            const type = m[0].includes("/reel/") ? "reel" : "p";
            return `https://www.instagram.com/${type}/${m[1]}/`;
        },

        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'countryId', 'audioLanguageId', 'infringementId', 'clientShare', 'keyword'],
        hiddenFields: ['searchEngine']
    },
    tiktok: {
        id: 'tiktok',
        category: 'social',
        urlRegex: /^https?:\/\/(www\.)?(tiktok\.com)\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@[^\s\/]+\/(?:video\/\d+|photo\/\d+|live)(?:\?[^\s]*)?/g,
        normalizeUrlMatch: (m) => {
            return m[0] + '/';
        },

        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'countryId', 'audioLanguageId', 'infringementId', 'clientShare', 'keyword', 'qualityOfPrintId'],
        hiddenFields: ['searchEngine']
    },
    dailymotion: {
        id: 'dailymotion',
        category: 'social',
        urlRegex: /^https?:\/\/(www\.)?(dailymotion\.com)\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?dailymotion\.com\/video\/([a-zA-Z0-9]+)(?:\?[^\s]*)?/g,
        normalizeUrlMatch: (m) => {
            return m[0].endsWith('/') ? m[0] : m[0] + '/';
        },

        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'countryId', 'audioLanguageId', 'infringementId', 'clientShare', 'keyword', 'qualityOfPrintId'],
        hiddenFields: ['searchEngine']
    },
    twitter: {
        id: 'twitter',
        category: 'social',
        urlRegex: /^https?:\/\/(www\.)?(twitter\.com|x\.com)\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?(?:twitter|x)\.com\/[A-Za-z0-9_]+\/status\/\d+(?:\/(?:photo|video)(?:\/\d+)?)?/g,
        normalizeUrlMatch: (m) => {
            return m[0] + '/';
        },
        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'countryId', 'audioLanguageId', 'infringementId', 'clientShare', 'keyword', 'qualityOfPrintId'],
        hiddenFields: ['tvChannel', 'searchEngine']
    },
    vod: {
        id: 'vod',
        category: 'sports',
        urlRegex: /.*/, // VOD can be any URL
        supportsAutoScreenshot: false,
        requiredFields: ['userId', 'clientId', 'assetId', 'tvChannelId', 'countryId', 'searchEngineId', 'audioLanguageId', 'infringementId', 'clientShare', 'infringingUrl', 'sourceUrl', 'keyword'],
        hiddenFields: []
    },
    live: {
        id: 'live',
        category: 'sports',
        urlRegex: /.*/, // Live can be any URL
        supportsAutoScreenshot: false,
        requiredFields: ['userId', 'clientId', 'assetId', 'tvChannelId', 'countryId', 'searchEngineId', 'audioLanguageId', 'infringementId', 'clientShare', 'infringingUrl', 'sourceUrl', 'keyword'],
        hiddenFields: [] // Everything shown
    }
};

// --- Dynamically Derived Variables ---
export const PLATFORMS = Object.keys(PLATFORM_REGISTRY).reduce((acc, key) => {
    acc[key.toUpperCase()] = key;
    return acc;
}, {});

export const SOCIAL_PLATFORMS = Object.values(PLATFORM_REGISTRY)
    .filter(p => p.category === 'social')
    .map(p => p.id);

export const SPORTS_PLATFORMS = Object.values(PLATFORM_REGISTRY)
    .filter(p => p.category === 'sports')
    .map(p => p.id);


// --- Helper Methods ---

export const getPlatformConfig = (platformId) => {
    return PLATFORM_REGISTRY[platformId] || PLATFORM_REGISTRY[PLATFORMS.VOD];
};

export const isSocialPlatform = (platformId) => {
    return getPlatformConfig(platformId).category === 'social';
};

export const isSportsPlatform = (platformId) => {
    return getPlatformConfig(platformId).category === 'sports';
};

export const identifyPlatformFromUrl = (url) => {
    if (!url) return PLATFORMS.VOD;

    // Look through the registry for a matching regex (excluding catch-alls like VOD/LIVE)
    for (const [id, config] of Object.entries(PLATFORM_REGISTRY)) {
        if (config.category === 'social' && config.urlRegex.test(url)) {
            return id;
        }
    }
    return PLATFORMS.VOD; // Default fallback
};

