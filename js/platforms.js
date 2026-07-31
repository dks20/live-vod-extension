// Required form fields for validation
export const REQUIRED_FORM_FIELDS_FOR_SPORTS = [
    'userId', 'clientId', 'assetId', 'tvChannelId', 'countryId',
    'searchEngineId', 'audioLanguageId', 'infringementId', 'clientShare',
    'infringingUrl', 'sourceUrl', 'keyword'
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
    facebook_marketplace: {
        id: 'facebook_marketplace',
        category: 'marketplace',
        urlRegex: /^https?:\/\/(www\.)?facebook\.com\/marketplace\/?.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?facebook\.com\/marketplace\/item\/(\d+)/g,
        normalizeUrlMatch: (m) => {
            return m[0].endsWith("/") ? m[0] : m[0] + "/";
        },

        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'infringementId', 'keyword', 'sellerName', 'shopUrl', 'listingPrice', 'listingCurrency'],
        hiddenFields: []
    },
    'meta-ads': {
        id: 'meta-ads',
        category: 'marketplace',
        // NOTE: must be checked before the generic 'facebook' entry
        urlRegex: /^https?:\/\/(www\.)?facebook\.com\/ads\/library\/?.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?facebook\.com\/ads\/library\/?[^\s]*/g,
        normalizeUrlMatch: (m) => {
            return m[0]; // keep the full Ads Library URL as-is
        },

        supportsAutoScreenshot: true,
        // Meta Ads only needs profile URL (shopUrl) and advertiser name (sellerName)
        requiredFields: ['userId', 'clientId', 'assetId', 'infringementId', 'keyword', 'sellerName', 'shopUrl'],
        // These marketplace fields are hidden for Meta Ads (shown for other marketplaces)
        hiddenMarketplaceFields: ['listingTitle', 'listingPrice', 'listingCurrency', 'sellerRating', 'sellerCountry', 'discount'],
        // These dropdowns are hidden for Meta Ads
        hiddenDropdowns: ['clientShare', 'sellerCountry', 'qualityOfPrint'],
        hiddenFields: []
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
        requiredFields: ['userId', 'clientId', 'assetId', 'countryId', 'audioLanguageId', 'infringementId', 'clientShare', 'keyword', 'qualityOfPrintId'],
        hiddenFields: ['searchEngine']
    },
    ebay: {
        id: 'ebay',
        category: 'marketplace',
        urlRegex: /^https?:\/\/(www\.)?ebay\.com\/itm\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?ebay\.com\/itm\/(\d+)/g,
        normalizeUrlMatch: (m) => {
            return m[0].endsWith("/") ? m[0] : m[0] + "/";
        },

        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'infringementId', 'keyword', 'sellerName', 'shopUrl', 'listingPrice', 'listingCurrency'],
        hiddenFields: []
    },
    amazon: {
        id: 'amazon',
        category: 'marketplace',
        urlRegex: /^https?:\/\/(www\.)?amazon\.(com|in|co\.uk)\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?amazon\.(?:com|in|co\.uk)\/(?:gp\/product|dp)\/([A-Z0-9]{10})/g,
        normalizeUrlMatch: (m) => {
            return `https://www.amazon.com/dp/${m[1]}/`;
        },

        supportsAutoScreenshot: true,
        requiredFields: ['userId', 'clientId', 'assetId', 'infringementId', 'keyword', 'sellerName', 'shopUrl', 'listingPrice', 'listingCurrency'],
        hiddenFields: []
    },
    instagram: {
        id: 'instagram',
        category: 'social',
        urlRegex: /^https?:\/\/(www\.)?instagram\.com\/.*$/,

        urlExtractionRegex: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:[^\/]+\/)?(?:p|reels?)(?:\/([A-Za-z0-9_-]+))?\/?(?:\?[^\s]*)?/g,
        normalizeUrlMatch: (m) => {
            return m[0].endsWith('/') ? m[0] : m[0] + '/';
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
            return m[0].endsWith('/') ? m[0] : m[0] + '/';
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
            return m[0].endsWith('/') ? m[0] : m[0] + '/';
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

// Dynamically generate ui properties for all platform definitions
Object.entries(PLATFORM_REGISTRY).forEach(([id, config]) => {
    if (config.category === 'social') {
        const hidden = config.hiddenFields || [];
        const required = config.requiredFields || [];

        config.ui = {
            showLiveVodContainer: false,
            showBatchUrlSection: true,
            showScreenshotSection: false,
            showGetUrlsBtn: false,
            showRecordBtn: false,
            showTextInputParents: false,
            showMarketplaceFields: false,
            urlInputLabel: 'Source URL',
            submitButtonText: 'Send all to Mediascan',
            dropdowns: {
                client: [true, true],
                asset: [true, true],
                country: [true, true],
                audioLanguage: [true, true],
                infringement: [true, true],
                clientShare: [true, true],
                searchEngine: [false, false],
                websiteLanguage: [false, false],
                tvChannel: [!hidden.includes('tvChannel'), required.includes('tvChannelId')],
                subtitleLanguage: [!hidden.includes('subtitleLanguage'), required.includes('subtitleLanguageId')],
                qualityOfPrint: [!hidden.includes('qualityOfPrint'), required.includes('qualityOfPrintId')]
            }
        };
    } else if (config.category === 'marketplace') {
        const hiddenDropdowns = config.hiddenDropdowns || [];
        config.ui = {
            showLiveVodContainer: false,
            showBatchUrlSection: false,
            showScreenshotSection: true,
            showGetUrlsBtn: false,
            showRecordBtn: false,
            showTextInputParents: false,
            showMarketplaceFields: true,
            urlInputLabel: 'Listing URL',
            submitButtonText: 'Send to Mediascan',
            dropdowns: {
                client: [true, true],
                asset: [true, true],
                country: [false, false],
                sellerCountry: hiddenDropdowns.includes('sellerCountry') ? [false, false] : [true, false],
                audioLanguage: [false, false],
                infringement: [true, true],
                clientShare: hiddenDropdowns.includes('clientShare') ? [false, false] : [true, false],
                searchEngine: [false, false],
                websiteLanguage: [false, false],
                tvChannel: [false, false],
                subtitleLanguage: [false, false],
                qualityOfPrint: hiddenDropdowns.includes('qualityOfPrint') ? [false, false] : [true, false]
            }
        };
    } else {
        // sports (vod / live)
        const isLive = id === 'live';
        config.ui = {
            showLiveVodContainer: true,
            showBatchUrlSection: false,
            showScreenshotSection: true,
            showGetUrlsBtn: true,
            showRecordBtn: isLive,
            showTextInputParents: true,
            showMarketplaceFields: false,
            urlInputLabel: 'Linking URL',
            submitButtonText: 'Send to Mediascan',
            dropdowns: {
                client: [true, true],
                asset: [true, true],
                country: [true, true],
                audioLanguage: [true, true],
                infringement: [true, true],
                clientShare: [true, true],
                searchEngine: [true, true],
                websiteLanguage: [true, false],
                tvChannel: [true, isLive],
                subtitleLanguage: [false, false],
                qualityOfPrint: [true, false]
            }
        };
    }
});

// --- Platforms Constants ---
export const PLATFORMS = {
    YOUTUBE: 'youtube',
    FACEBOOK: 'facebook',
    FACEBOOK_MARKETPLACE: 'facebook_marketplace',
    META_ADS: 'meta-ads',
    EBAY: 'ebay',
    AMAZON: 'amazon',
    INSTAGRAM: 'instagram',
    TIKTOK: 'tiktok',
    DAILYMOTION: 'dailymotion',
    TWITTER: 'twitter',
    VOD: 'vod',
    LIVE: 'live'
};

export const SOCIAL_PLATFORMS = Object.keys(PLATFORM_REGISTRY).filter(id => PLATFORM_REGISTRY[id].category === 'social');



// --- Helper Methods ---

// Returns the platform configuration object, falling back to VOD config if not found
export function getPlatformConfig(platformId) {
    return PLATFORM_REGISTRY[platformId] || PLATFORM_REGISTRY.vod;
}

// Check if a platform belongs to social category
export function isSocialPlatform(platformId) {
    const config = getPlatformConfig(platformId);
    return config.category === 'social';
}

// Check if a platform belongs to sports category
export function isSportsPlatform(platformId) {
    const config = getPlatformConfig(platformId);
    return config.category === 'sports';
}

// Check if a platform belongs to marketplace category
export function isMarketplacePlatform(platformId) {
    const config = getPlatformConfig(platformId);
    return config.category === 'marketplace';
}

// Scans an active URL to see if it matches any registered social or marketplace platforms
export function identifyPlatformFromUrl(url) {
    if (!url) return PLATFORMS.VOD;

    // Check matches for social and marketplace platforms (order matters: more specific first)
    for (const [id, config] of Object.entries(PLATFORM_REGISTRY)) {
        if ((config.category === 'social' || config.category === 'marketplace') && config.urlRegex.test(url)) {
            return id;
        }
    }

    // Default fallback if no match
    return PLATFORMS.VOD;
}
