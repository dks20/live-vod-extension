/**
 * Form Module — js/modules/form.js
 *
 * Responsible for reading form inputs and assembling the data payload
 * that gets submitted to the Mediascan backend.
 *
 * Why a separate module?
 *  - getFormData is called from multiple places (submitForm, Validate & Save,
 *    submitYoutubeForm) so centralising it here avoids duplication.
 *  - The payload shape differs between social platforms (YouTube / Instagram /
 *    Facebook) and sports platforms (VOD / LIVE), so the branching logic here
 *    is easier to understand and maintain in isolation.
 *
 * Exports:
 *  - getFormData(platform, dependencies) — the main public function
 */

// ---- Platform helpers and constants ----
import { ELEMENT_IDS } from '../config.js';
import { PLATFORMS, isSocialPlatform, isSportsPlatform, isMarketplacePlatform, getPlatformConfig } from '../platforms.js';
import { isToggled } from '../state.js';
import { saveKeywordDefault, loadKeywordDefault, deleteKeywordDefault } from '../utils/storage.js';
import {
    displayErrorMessage as showError,
    displaySuccessMessage as showSuccess
} from '../utils/ui.js';

// ---- Dropdown selection reader ----
import { getSelectedValue } from './dropdowns.js';

// ---- Cached DOM element references ----
import { elements } from './dom.js';


// ============================================================
// getFormData
// ============================================================

/**
 * Assemble the form payload for the currently active platform.
 *
 * Reads all relevant inputs (dropdowns, text fields, toggles) and returns a
 * plain object ready to be passed to the API submission function.
 *
 * The shape of the returned object varies by platform:
 *  - Social platforms (YouTube / Instagram / Facebook) include platform-specific
 *    fields (e.g. qualityOfPrint, subtitleLanguage) and an optional single-URL
 *    array when in "Single" toggle mode.
 *  - Sports platforms (VOD / LIVE) include source URL, M3U8 URL, note, DDL     
 *    fields, and extra source URLs.
 *  - Any other platform returns only the base fields.
 *
 * @param {string}   platform       - Active platform key (e.g. "youtube", "vod", "live")
 * @param {Object}   dependencies           - Injected dependencies to avoid circular imports:
 *   @param {string|null} dependencies.userId          - Logged-in user ID from popup.js state
 *   @param {Function}    dependencies.getSelectedSourceUrl - Returns the currently selected source URL
 *
 * @returns {Object} The assembled form payload ready for API submission.
 */
export function getFormData(platform = 'vod', dependencies = {}) {
    const { userId = null, getSelectedSourceUrl } = dependencies;
    const config = getPlatformConfig(platform);
    const hasClientShare = config?.ui?.dropdowns?.clientShare?.[0] !== false;

    // ------------------------------------------------------------------
    // BASE FIELDS — common across all platforms
    // ------------------------------------------------------------------
    const formData = {
        userId,                                                   // Authenticated user ID     
        clientId: getSelectedValue('client'),              // Selected client
        assetId: getSelectedValue('asset'),               // Selected asset / title
        infringementId: getSelectedValue('infringement'),        // Type of infringement
        keyword: document.getElementById('keywordInput')?.value || '',
        season: document.getElementById('seasonInput')?.value?.trim() || null,
        episode: document.getElementById('episodeInput')?.value?.trim() || null,
    };

    if (hasClientShare) {
        formData.clientShare = getSelectedValue('clientShare');
    }

    // Marketplace platforms do not require countryId and audioLanguageId
    if (!isMarketplacePlatform(platform)) {
        formData.countryId = getSelectedValue('country');
        formData.audioLanguageId = getSelectedValue('audioLanguage');
    }

    // The current infringing / source URL displayed in the URL input
    const currentInfringingUrl = document.getElementById(ELEMENT_IDS.CURRENT_INFRINGING_URL)?.value || '';

    // Whether the user has toggled to "Single" (Submit one URL) mode
    const isSingleMode = isToggled();

    // ------------------------------------------------------------------
    // SOCIAL PLATFORM FIELDS (YouTube / Instagram / Facebook)
    // ------------------------------------------------------------------
    if (isSocialPlatform(platform)) {
        const config = getPlatformConfig(platform);

        // List of all possible optional social fields
        const allSocialFields = ['qualityOfPrint', 'tvChannel', 'subtitleLanguage'];

        // Build the social-specific part of the payload dynamically
        // If a field is NOT listed in the platform's hiddenFields, we extract it.
        const socialPayload = allSocialFields.reduce((acc, fieldName) => {
            const fieldId = `${fieldName}Id`;

            // Check if this field is explicitly hidden in the registry
            const isHidden = config?.hiddenFields?.includes(fieldName) ||
                config?.hiddenFields?.includes(fieldId);

            if (!isHidden) {
                acc[fieldId] = getSelectedValue(fieldName);
            }
            return acc;
        }, {});

        return {
            ...formData,
            ...socialPayload,
            // In Single mode, include the current URL so only one is submitted
            ...(isSingleMode ? { urls: [currentInfringingUrl] } : {}),
            singleSend: isSingleMode,
        };
    }

    // ------------------------------------------------------------------
    // MARKETPLACE PLATFORM FIELDS (Facebook Marketplace / eBay / Amazon / Meta Ads)
    // ------------------------------------------------------------------
    if (isMarketplacePlatform(platform)) {
        // Meta Ads only captures the advertiser profile URL and name
        if (platform === 'meta-ads') {
            return {
                ...formData,
                singleSend: true,
                infringingUrl: currentInfringingUrl,
                shopUrl: document.getElementById('shopUrlInput')?.value?.trim() || '',
                sellerName: document.getElementById('sellerNameInput')?.value?.trim() || '',
            };
        }

        // All other marketplace platforms: full payload
        return {
            ...formData,
            singleSend: true, // Marketplace platforms always submit a single URL
            qualityOfPrintId: getSelectedValue('qualityOfPrint'),
            infringingUrl: currentInfringingUrl,
            listingTitle: document.getElementById('listingTitleInput')?.value?.trim() || '',
            sellerName: document.getElementById('sellerNameInput')?.value?.trim() || '',
            shopUrl: document.getElementById('shopUrlInput')?.value?.trim() || '',
            listingPrice: parseFloat(document.getElementById('listingPriceInput')?.value) || 0,
            listingCurrency: document.getElementById('listingCurrencyInput')?.value?.trim() || '',
            sellerRating: parseFloat(document.getElementById('sellerRatingInput')?.value) || null,
            sellerCountryId: getSelectedValue('sellerCountry'), // Uses the marketplace-specific dropdown
            discount: document.getElementById('discountInput')?.value?.trim() || '',
        };
    }


    // ------------------------------------------------------------------
    // SPORTS PLATFORM FIELDS (VOD / LIVE)
    // ------------------------------------------------------------------
    if (isSportsPlatform(platform)) {
        const m3u8Value = elements.currentM3u8UrlInput?.value?.trim() || '';
        const sourceValue = getSelectedSourceUrl?.() || '';

        // Validate that the source URL isn't a placeholder message
        const INVALID_PLACEHOLDERS = [
            'No iframe URLs found',
            'No iframe or stream URLs found',
            'Loading...',
            'Error fetching URLs',
        ];
        const isSourceValid = sourceValue && !INVALID_PLACEHOLDERS.includes(sourceValue);

        // Validate that the M3U8 URL isn't a placeholder message
        const INVALID_M3U8 = ['No HLS URLs found', 'Loading...', 'Error fetching URLs'];
        const isM3u8Valid = m3u8Value && !INVALID_M3U8.includes(m3u8Value);

        // Parse extra source URLs from the textarea (one per line)
        const extraSourceRaw = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT)?.value || '';
        const otherSourceurls = extraSourceRaw.split('\n').map(s => s.trim()).filter(Boolean);

        return {
            ...formData,
            tvChannelId: getSelectedValue('tvChannel'),
            websiteLanguageId: getSelectedValue('websiteLanguage'),
            qualityOfPrintId: getSelectedValue('qualityOfPrint'),
            searchEngineId: getSelectedValue('searchEngine'),
            infringingUrl: currentInfringingUrl,
            // Prefer source URL; fall back to M3U8 URL if source not available
            sourceUrl: isSourceValid ? sourceValue : isM3u8Valid ? m3u8Value : '',
            otherSourceurls,
            note: document.getElementById('noteInput')?.value || '',
            ddlIndex1: document.getElementById('ddlInput1')?.value || '',
            ddlIndex2: document.getElementById('ddlInput2')?.value || '',
            ddlIndex3: document.getElementById('ddlInput3')?.value || '',
            m3u8Url: document.getElementById(ELEMENT_IDS.CURRENT_M3U8_URL)?.value || '',
        };
    }

    // ------------------------------------------------------------------
    // FALLBACK — return only base fields for unrecognised platforms
    // ------------------------------------------------------------------
    console.warn(`⚠️ getFormData: unrecognised platform "${platform}", returning base fields only`);
    return formData;
}

/**
 * Update keyword button visibility based on current default.
 */
export async function updateKeywordButtonVisibility() {
    const keywordBtn = document.getElementById('keywordDefaultBtn');
    const keywordInput = document.getElementById('keywordInput');

    if (!keywordBtn || !keywordInput) {
        console.warn("Keyword default elements not found");
        return;
    }

    const keywordDefault = await loadKeywordDefault();

    if (keywordDefault) {
        keywordBtn.innerHTML = "🔄 Reset Default";
        keywordBtn.style.background = "#0a4b9c";
        keywordBtn.style.color = "#ffffff";
        keywordBtn.style.display = "inline-block";
        console.log("📋 Keyword default exists - showing reset button");
        return;
    }

    const hasKeyword = keywordInput.value.trim().length > 0;
    keywordBtn.innerHTML = "✅ Mark Default";
    keywordBtn.style.background = "#ff9728";
    keywordBtn.style.color = "#ffffff";
    keywordBtn.style.display = hasKeyword ? "inline-block" : "none";
    console.log(`📋 Keyword content: ${hasKeyword ? 'present' : 'empty'} - ${hasKeyword ? 'showing' : 'hiding'} mark button`);
}

/**
 * Initialize keyword default functionality.
 */
export async function setupKeywordDefault() {
    const keywordBtn = document.getElementById('keywordDefaultBtn');
    const keywordInput = document.getElementById('keywordInput');

    if (!keywordBtn || !keywordInput) {
        console.warn("Keyword default elements not found");
        return;
    }

    async function saveKeywordDefaultValue() {
        const keywordValue = keywordInput.value.trim();

        if (!keywordValue) {
            showError("Please enter a keyword before marking as default");
            return;
        }

        await saveKeywordDefault(keywordValue);
        showSuccess("Keyword default saved successfully!", 2000);
        await updateKeywordButtonVisibility();
    }

    async function loadKeywordDefaultValue() {
        const keywordDefault = await loadKeywordDefault();

        if (keywordDefault) {
            keywordInput.value = keywordDefault;
            console.log("✅ Loaded keyword default:", keywordDefault);

            const event = new Event('input');
            keywordInput.dispatchEvent(event);
        }
    }

    async function deleteKeywordDefaultValue() {
        keywordInput.value = "";
        keywordInput.focus();
        await deleteKeywordDefault();
        showSuccess("Keyword default deleted successfully!", 2000);
        await updateKeywordButtonVisibility();
    }

    keywordBtn.addEventListener("click", async () => {
        const keywordDefault = await loadKeywordDefault();

        if (keywordDefault) {
            await deleteKeywordDefaultValue();
        } else {
            await saveKeywordDefaultValue();
        }
    });

    await loadKeywordDefaultValue();
    await updateKeywordButtonVisibility();
}

// ------------------------------------------------------------------
// Appends every entry from a plain object onto a FormData instance.
// Arrays → one append per value; null / undefined / "" are skipped.
// Shared by api.js and background/screenshot.js when building
// multipart POST payloads — single place so the skip rules stay consistent.
// ------------------------------------------------------------------
export function appendObjectToFormData(formData, obj) {
    Object.entries(obj).forEach(([key, value]) => {
        if (Array.isArray(value)) {
            value.forEach(v => formData.append(key, v));
        } else if (value !== null && value !== undefined && value !== '') {
            formData.append(key, value);
        }
    });
}
