/**
 * Validation Utilities - Form validation and text processing
 * 
 * Provides validation functions for:
 * - URL and domain validation
 * - Form data completeness checking
 * - Required field validation
 * - Client-specific validation rules
 */

import { REQUIRED_FORM_FIELDS_FOR_SPORTS, REQUIRED_FORM_FIELDS_FOR_SOCIALMEDIA, INVALID_SOURCE_URL_VALUES } from '../config.js';
import { checkIsNagraClient } from './storage.js';

/**
 * Validate if text is a valid URL or domain
 * 
 * Accepts both complete URLs (https://example.com) and domains (example.com)
 * Automatically adds http:// protocol if missing
 * 
 * @param {string} text - The URL or domain to validate
 * @returns {boolean} - True if valid URL/domain, false otherwise
 * 
 * @example
 * isValidUrlOrDomain("https://example.com") // true
 * isValidUrlOrDomain("example.com") // true  
 * isValidUrlOrDomain("invalid") // false
 */
export function isValidUrlOrDomain(text) {
  console.log("🔍 Validating URL/Domain:", text);

  // Basic validation - must be non-empty string
  if (typeof text !== "string" || !text.trim()) {
    console.log("❌ Not a valid string or empty");
    return false;
  }

  const input = text.trim();

  // Try parsing as URL
  try {
    // Add http:// if no protocol specified
    const url = new URL(input.includes("://") ? input : "http://" + input);
    const hostname = url.hostname;
    console.log("Hostname:", hostname);

    // Must have at least domain.tld format
    const parts = hostname.split(".");
    if (parts.length < 2) {
      console.log("Missing TLD");
      return false;
    }

    // Validate each part of hostname
    // Each part must: contain only letters/numbers/hyphens, not start/end with hyphen
    const isValid = parts.every(
      p => /^[a-zA-Z0-9-]+$/.test(p) && !p.startsWith("-") && !p.endsWith("-")
    );

    console.log(isValid ? "Valid URL/domain" : "Invalid hostname parts");
    return isValid;
  } catch (error) {
    console.log("Invalid URL format:", error.message);
    return false;
  }
}

/**
 * Validate form data for completeness and correctness
 * 
 * Performs comprehensive validation including:
 * - Required field checking
 * - URL format validation  
 * - Client-specific validation (Nagra clients)
 * 
 * @param {Object} formData - Form data object to validate
 * @returns {Object} - Validation result with isValid flag and error details
 * @returns {boolean} returns.isValid - True if all validations pass
 * @returns {Array} returns.missingFields - List of missing required fields
 * @returns {Array} returns.invalidFields - List of fields with validation errors
 */
export async function validateFormData(formData, platform = "vod") {
  const missingFields = [];
  const invalidFields = [];

  if (platform === "youtube" || platform === "instagram" || platform === "facebook") {
    console.log(`Validating for ${platform} platform`);
    if (platform === "facebook") {
      if (!formData['qualityOfPrintId'] || formData['qualityOfPrintId'].toString().trim() === "") {
        missingFields.push('qualityOfPrintId');
      }
    }
    for (const field of REQUIRED_FORM_FIELDS_FOR_SOCIALMEDIA) {
      console.log("--------------", field)
      if (!formData[field] || formData[field].toString().trim() === "") {
        missingFields.push(field);
      }
    }
  }
  else if (platform === "vod" || platform === "live") {
    console.log("Validating for Sports platform");
    // Step 1: Check all required fields are present and not empty
    for (const field of REQUIRED_FORM_FIELDS_FOR_SPORTS) {
      if (field === "tvChannelId" && platform === "vod") {
        continue;
      }
      if (!formData[field] || formData[field].toString().trim() === "") {
        missingFields.push(field);
      }
    }

    // Step 2: Validate URL fields
    const sourceUrl = formData.sourceUrl;
    if (sourceUrl && INVALID_SOURCE_URL_VALUES.includes(sourceUrl)) {
      invalidFields.push({
        field: 'sourceUrl',
        message: 'Source URL is invalid. Please ensure valid iframe URLs are found on the page.'
      });
    }

    // Validate URL format for source URL
    if (sourceUrl && !invalidFields.some(f => f.field === 'sourceUrl')) {
      console.log("🔗 Validating Source URL:", sourceUrl);
      if (!isValidUrlOrDomain(sourceUrl.trim())) {
        console.log("❌ Source URL validation failed");
        invalidFields.push({
          field: 'sourceUrl',
          message: 'Source URL is invalid. Please check the format.'
        });
      } else {
        console.log("✅ Source URL validation passed");
      }
    }
    console.log("formData.client", formData.clientId);
    const isNagra = await checkIsNagraClient(formData.clientId);
    const ddlIndex1 = formData.ddlIndex1;
    if (isNagra && !formData.ddlIndex1.toString().trim()) {
      missingFields.push('ddlIndex1');
    }
    // Validate DDL Index 1 (only if not empty)
    if (ddlIndex1 && ddlIndex1.toString().trim() && !invalidFields.some(f => f.field === 'ddlIndex1')) {
      console.log("🔗 Validating DDL Index 1:", ddlIndex1);
      if (!isValidUrlOrDomain(ddlIndex1.toString().trim())) {
        console.log("❌ DDL Index 1 validation failed");
        invalidFields.push({
          field: 'ddlIndex1',
          message: 'DDL Index 1 is invalid. Please check the format.'
        });
      } else {
        console.log("✅ DDL Index 1 validation passed");
      }
    }
  }

  return {
    isValid: missingFields.length === 0 && invalidFields.length === 0,
    missingFields,
    invalidFields
  };
}

/**
 * Count words in text
 */
export function countWordsInText(text) {
  if (!text || typeof text !== 'string') {
    return 0;
  }

  return text.trim().split(/\s+/).filter(word => word.length > 0).length;
}


/**
 * Truncate text to fit within word limit
 */
export function truncateTextToWordLimit(text, maxWords) {
  if (!text || typeof text !== 'string') {
    return '';
  }

  const words = text.trim().split(/\s+/);
  return words.slice(0, maxWords).join(' ');
}

/**
 * Setup word counter for text input field
 */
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

  // Add input event listener for real-time word counting
  input.addEventListener("input", () => {
    let words = countWordsInText(input.value);

    // Truncate text if it exceeds word limit
    if (words > maxWords) {
      input.value = truncateTextToWordLimit(input.value, maxWords);
      words = maxWords;
    }

    // Update word count display
    wordLimitSpan.textContent = `(${words} / ${maxWords} words)`;
  });

  // Initialize word count display
  const initialWords = countWordsInText(input.value);
  wordLimitSpan.textContent = `(${initialWords} / ${maxWords} words)`;
}

/**
 * Validate URL format
 */
export function validateUrlFormat(url) {
  if (!url || typeof url !== 'string') {
    return false;
  }

  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}



