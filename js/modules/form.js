// form.js — Reads form inputs and assembles the data payload for the backend.
// Centralised here because getFormData is called from multiple places
// (submitForm, Validate & Save, submitYoutubeForm).

import { ELEMENT_IDS } from '../config.js';
import { PLATFORMS, isSocialPlatform, isSportsPlatform, isMarketplacePlatform, getPlatformConfig } from '../platforms.js';
import { isToggled } from '../state.js';
import { saveKeywordDefault, loadKeywordDefault, deleteKeywordDefault } from '../utils/storage.js';
import {
    displayErrorMessage as showError,
    displaySuccessMessage as showSuccess
} from '../utils/ui.js';
import { getSelectedValue } from './dropdowns.js';
import { elements } from './dom.js';


// Assemble the form payload for the active platform.
// Shape varies by platform: social adds subtitle/tvChannel fields, sports adds
// source URL + M3U8 + DDL, marketplace adds listingTitle/sellerName/etc.
// `dependencies` carries userId and getSelectedSourceUrl to avoid circular imports.
export function getFormData(platform = 'vod', dependencies = {}) {
    const { userId = null, userName = null, getSelectedSourceUrl } = dependencies;
    const config = getPlatformConfig(platform);
    const hasClientShare = config?.ui?.dropdowns?.clientShare?.[0] !== false;

    // Base fields shared across all platforms.
    const formData = {
        userId,
        userName: userName || 'DK.SINGH',
        clientId: getSelectedValue('client'),
        assetId: getSelectedValue('asset'),
        infringementId: getSelectedValue('infringement'),
        keyword: document.getElementById('keywordInput')?.value || '',
        season: document.getElementById('seasonInput')?.value?.trim() || null,
        episode: document.getElementById('episodeInput')?.value?.trim() || null,
    };

    if (hasClientShare) formData.clientShare = getSelectedValue('clientShare');

    // Marketplace platforms don't use country or audioLanguage.
    if (!isMarketplacePlatform(platform)) {
        formData.countryId = getSelectedValue('country');
        formData.audioLanguageId = getSelectedValue('audioLanguage');
    }

    const currentInfringingUrl = document.getElementById(ELEMENT_IDS.CURRENT_INFRINGING_URL)?.value || '';
    const isSingleMode = isToggled();

    // Social platforms (YouTube / Instagram / Facebook): add optional fields per platform config.
    if (isSocialPlatform(platform)) {
        const config = getPlatformConfig(platform);
        const allSocialFields = ['qualityOfPrint', 'tvChannel', 'subtitleLanguage'];

        // Include each field unless the platform's hiddenFields list marks it as hidden.
        const socialPayload = allSocialFields.reduce((acc, fieldName) => {
            const fieldId = `${fieldName}Id`;
            const isHidden = config?.hiddenFields?.includes(fieldName) ||
                config?.hiddenFields?.includes(fieldId);
            if (!isHidden) acc[fieldId] = getSelectedValue(fieldName);
            return acc;
        }, {});

        return {
            ...formData,
            ...socialPayload,
            // In Single mode, include the current URL as the only element of urls[].
            ...(isSingleMode ? { urls: [currentInfringingUrl] } : {}),
            singleSend: isSingleMode,
        };
    }

    // Marketplace platforms — Meta Ads is a special case (only shopUrl + sellerName).
    if (isMarketplacePlatform(platform)) {
        if (platform === 'meta-ads') {
            return {
                ...formData,
                singleSend: true,
                infringingUrl: currentInfringingUrl,
                shopUrl: document.getElementById('shopUrlInput')?.value?.trim() || '',
                sellerName: document.getElementById('sellerNameInput')?.value?.trim() || '',
            };
        }

        // All other marketplaces: full payload with listing/seller fields.
        return {
            ...formData,
            singleSend: true,
            qualityOfPrintId: getSelectedValue('qualityOfPrint'),
            infringingUrl: currentInfringingUrl,
            listingTitle: document.getElementById('listingTitleInput')?.value?.trim() || '',
            sellerName: document.getElementById('sellerNameInput')?.value?.trim() || '',
            shopUrl: document.getElementById('shopUrlInput')?.value?.trim() || '',
            listingPrice: parseFloat(document.getElementById('listingPriceInput')?.value) || 0,
            listingCurrency: document.getElementById('listingCurrencyInput')?.value?.trim() || '',
            sellerRating: parseFloat(document.getElementById('sellerRatingInput')?.value) || null,
            sellerCountryId: getSelectedValue('sellerCountry'),
            discount: document.getElementById('discountInput')?.value?.trim() || '',
        };
    }

    // Sports platforms (VOD / LIVE): source URL + M3U8 + DDL + extra source URLs.
    if (isSportsPlatform(platform)) {
        const m3u8Value = elements.currentM3u8UrlInput?.value?.trim() || '';
        const sourceValue = getSelectedSourceUrl?.() || '';

        // Skip placeholder messages that getUrlsFromPage writes when nothing is found.
        const INVALID_PLACEHOLDERS = [
            'No iframe URLs found',
            'No iframe or stream URLs found',
            'Loading...',
            'Error fetching URLs',
        ];
        const isSourceValid = sourceValue && !INVALID_PLACEHOLDERS.includes(sourceValue);
        const INVALID_M3U8 = ['No HLS URLs found', 'Loading...', 'Error fetching URLs'];
        const isM3u8Valid = m3u8Value && !INVALID_M3U8.includes(m3u8Value);

        // Extra source URLs are one per line in the textarea.
        const extraSourceRaw = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT)?.value || '';
        const otherSourceurls = extraSourceRaw.split('\n').map(s => s.trim()).filter(Boolean);

        return {
            ...formData,
            tvChannelId: getSelectedValue('tvChannel'),
            websiteLanguageId: getSelectedValue('websiteLanguage'),
            qualityOfPrintId: getSelectedValue('qualityOfPrint'),
            searchEngineId: getSelectedValue('searchEngine'),
            infringingUrl: currentInfringingUrl,
            // Prefer the source URL; fall back to M3U8 if source is a placeholder.
            sourceUrl: isSourceValid ? sourceValue : isM3u8Valid ? m3u8Value : '',
            otherSourceurls,
            note: document.getElementById('noteInput')?.value || '',
            ddlIndex1: document.getElementById('ddlInput1')?.value || '',
            ddlIndex2: document.getElementById('ddlInput2')?.value || '',
            ddlIndex3: document.getElementById('ddlInput3')?.value || '',
            m3u8Url: document.getElementById(ELEMENT_IDS.CURRENT_M3U8_URL)?.value || '',
        };
    }

    console.warn(`getFormData: unrecognised platform "${platform}", returning base fields only`);
    return formData;
}

// Show the "Mark Default" / "Reset Default" button based on whether a default is saved.
export async function updateKeywordButtonVisibility() {
    const keywordBtn = document.getElementById('keywordDefaultBtn');
    const keywordInput = document.getElementById('keywordInput');

    if (!keywordBtn || !keywordInput) {
        console.warn("Keyword default elements not found");
        return;
    }

    const keywordDefault = await loadKeywordDefault();

    if (keywordDefault) {
        keywordBtn.innerHTML = "Reset Default";
        keywordBtn.style.background = "#0a4b9c";
        keywordBtn.style.color = "#ffffff";
        keywordBtn.style.display = "inline-block";
        return;
    }

    const hasKeyword = keywordInput.value.trim().length > 0;
    keywordBtn.innerHTML = "Mark Default";
    keywordBtn.style.background = "#ff9728";
    keywordBtn.style.color = "#ffffff";
    keywordBtn.style.display = hasKeyword ? "inline-block" : "none";
}

// Initialise keyword default functionality — restore saved default + wire the
// Mark/Reset button so a click either saves the current keyword or clears the saved one.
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
            keywordInput.dispatchEvent(new Event('input')); // trigger validation / counters
        }
    }

    async function deleteKeywordDefaultValue() {
        keywordInput.value = "";
        keywordInput.focus();
        await deleteKeywordDefault();
        showSuccess("Keyword default deleted successfully!", 2000);
        await updateKeywordButtonVisibility();
    }

    // Click = save if no default exists, otherwise delete.
    keywordBtn.addEventListener("click", async () => {
        const keywordDefault = await loadKeywordDefault();
        if (keywordDefault) await deleteKeywordDefaultValue();
        else await saveKeywordDefaultValue();
    });

    await loadKeywordDefaultValue();
    await updateKeywordButtonVisibility();
}

// Append every entry from a plain object onto a FormData instance.
// Arrays → one append per value; null / undefined / "" are skipped.
// Shared by api.js and background/screenshot.js for multipart POST payloads.
export function appendObjectToFormData(formData, obj) {
    Object.entries(obj).forEach(([key, value]) => {
        if (Array.isArray(value)) {
            value.forEach(v => formData.append(key, v));
        } else if (value !== null && value !== undefined && value !== '') {
            formData.append(key, value);
        }
    });
}
