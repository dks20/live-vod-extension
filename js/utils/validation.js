// validation.js — Form validation, URL validation, and word-count helpers for text inputs.

import { INVALID_SOURCE_URL_VALUES } from '../config.js';
import { getPlatformConfig, isSocialPlatform, isMarketplacePlatform, REQUIRED_FORM_FIELDS_FOR_SPORTS } from '../platforms.js';
import { checkIsNagraClient } from './storage.js';

// Returns true if text is a valid URL or domain (e.g. https://example.com or example.com).
// Adds http:// automatically if no protocol present.
export function isValidUrlOrDomain(text) {
  if (typeof text !== "string" || !text.trim()) return false;

  const input = text.trim();
  try {
    const url = new URL(input.includes("://") ? input : "http://" + input);
    const hostname = url.hostname;

    // Must have at least domain.tld format.
    const parts = hostname.split(".");
    if (parts.length < 2) return false;

    // Each part: only letters/numbers/hyphens, not start/end with hyphen.
    return parts.every(p => /^[a-zA-Z0-9-]+$/.test(p) && !p.startsWith("-") && !p.endsWith("-"));
  } catch {
    return false;
  }
}

// Validate the form data for the active platform.
// Returns { isValid, missingFields[], invalidFields[] }.
// - Social/Marketplace: checks requiredFields from the platform config.
// - Sports (VOD/LIVE): checks REQUIRED_FORM_FIELDS_FOR_SPORTS, validates source
//   URL format, and requires DDL Index 1 only for Nagra clients.
export async function validateFormData(formData, platform = "vod") {
  const missingFields = [];
  const invalidFields = [];

  if (isSocialPlatform(platform) || isMarketplacePlatform(platform)) {
    const config = getPlatformConfig(platform);
    const requiredFields = config.requiredFields || [];
    for (const field of requiredFields) {
      if (!formData[field] || formData[field].toString().trim() === "") {
        missingFields.push(field);
      }
    }
  } else if (platform === "vod" || platform === "live") {
    // Step 1: all required fields present.
    for (const field of REQUIRED_FORM_FIELDS_FOR_SPORTS) {
      // tvChannel is only required for LIVE, not VOD.
      if (field === "tvChannelId" && platform === "vod") continue;
      if (!formData[field] || formData[field].toString().trim() === "") {
        missingFields.push(field);
      }
    }

    // Step 2: source URL must not be a placeholder and must have a valid format.
    const sourceUrl = formData.sourceUrl;
    if (sourceUrl && INVALID_SOURCE_URL_VALUES.includes(sourceUrl)) {
      invalidFields.push({
        field: 'sourceUrl',
        message: 'Source URL is invalid. Please ensure valid iframe URLs are found on the page.'
      });
    } else if (sourceUrl && !isValidUrlOrDomain(sourceUrl.trim())) {
      invalidFields.push({
        field: 'sourceUrl',
        message: 'Source URL is invalid. Please check the format.'
      });
    }

    // Step 3: DDL Index 1 is mandatory for Nagra clients + must be a valid URL if present.
    const isNagra = await checkIsNagraClient(formData.clientId);
    const ddlIndex1 = formData.ddlIndex1;
    if (isNagra && (!ddlIndex1 || !ddlIndex1.toString().trim())) {
      missingFields.push('ddlIndex1');
    } else if (ddlIndex1 && ddlIndex1.toString().trim() && !isValidUrlOrDomain(ddlIndex1.toString().trim())) {
      // Guard: .toString() on undefined returns the string "undefined" — check
      // existence first so we don't falsely validate that string as a URL.
      invalidFields.push({
        field: 'ddlIndex1',
        message: 'DDL Index 1 is invalid. Please check the format.'
      });
    }
  }

  return {
    isValid: missingFields.length === 0 && invalidFields.length === 0,
    missingFields,
    invalidFields
  };
}

// Count words in a text string (whitespace-separated).
export function countWordsInText(text) {
  if (!text || typeof text !== 'string') return 0;
  return text.trim().split(/\s+/).filter(word => word.length > 0).length;
}

// Truncate text to fit within maxWords.
export function truncateTextToWordLimit(text, maxWords) {
  if (!text || typeof text !== 'string') return '';
  return text.trim().split(/\s+/).slice(0, maxWords).join(' ');
}

// Wire a real-time word counter to a text input — updates the `.word-limit`
// span next to the input on every keystroke, truncating if over the limit.
export function setupWordCounterForInput(inputId, maxWords) {
  const input = document.getElementById(inputId);
  const fieldGroup = input?.closest('.text-field');
  const wordLimitSpan =
    fieldGroup?.querySelector('.user-label .word-limit') ||
    input?.nextElementSibling?.querySelector?.('.word-limit') ||
    input?.previousElementSibling?.querySelector?.('.word-limit');

  if (!input || !wordLimitSpan) {
    console.warn(`Word counter setup failed: Elements not found for input ID "${inputId}"`);
    return;
  }

  const update = () => {
    let words = countWordsInText(input.value);
    if (words > maxWords) {
      input.value = truncateTextToWordLimit(input.value, maxWords);
      words = maxWords;
    }
    wordLimitSpan.textContent = `(${words} / ${maxWords} words)`;
  };

  input.addEventListener("input", update);
  update(); // initial count
}