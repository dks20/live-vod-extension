// ============================================================
// aiExtractor.js — Generic Marketplace Auto-Fill (DOM-only)
//
// How it works (for EVERY marketplace, including Meta Ads):
//
//  Reads CSS selectors from scrapers/marketplace-selectors.json
//  and pulls field values directly from the page DOM.
//  The results are then normalized and written into the extension popup form.
//
// To add a new marketplace:
//   1. Add a new entry in scrapers/marketplace-selectors.json
//   2. Add the platform in js/platforms.js
//   Nothing else needs to change in this file.
// ============================================================

import { scrapeMarketplacePage } from './domScraper.js';
import { autoSelectDropdownByName } from './dropdowns.js';
import { DROPDOWN_TYPES } from '../config.js';


// ── Currency helpers ──────────────────────────────────────
// Converts currency symbols (₹ $ € …) to ISO 4217 codes (INR USD EUR …).
// Extend this map when you add marketplaces that use other currencies.

const CURRENCY_SYMBOL_TO_ISO = {
    '₹': 'INR', '$': 'USD', '€': 'EUR', '£': 'GBP',
    '¥': 'JPY', '₩': 'KRW', '₺': 'TRY', '₽': 'RUB',
    'A$': 'AUD', 'C$': 'CAD', 'S$': 'SGD', 'د.إ': 'AED',
    'R': 'ZAR', 'R$': 'BRL'
};

function symbolToISO(symbol) {
    return CURRENCY_SYMBOL_TO_ISO[symbol] || symbol;
}


// ── URL cleaner ───────────────────────────────────────────
// Strips query strings and hashes from seller profile URLs.
// Special case: profile.php URLs MUST keep the ?id= param (it IS the identity).

function cleanProfileUrl(rawUrl) {
    if (!rawUrl) return '';
    try {
        // Make relative URLs (like /some-page) absolute
        if (rawUrl.startsWith('/')) rawUrl = 'https://www.facebook.com' + rawUrl;

        const parsed = new URL(rawUrl);

        // profile.php?id=123 — keep the id query param, drop everything else
        if (parsed.pathname === '/profile.php') {
            const id = parsed.searchParams.get('id');
            return id ? `${parsed.origin}/profile.php?id=${id}` : rawUrl;
        }

        // All other URLs — keep only origin + pathname (no query/hash noise)
        return parsed.origin + parsed.pathname;
    } catch {
        return rawUrl; // Return as-is if URL parsing fails
    }
}


// ── Form filler ───────────────────────────────────────────
// Writes scraped/merged data into the extension popup form inputs.
// Only fills inputs that exist in the DOM (so it's safe for all platforms —
// meta-ads only has shopUrl + sellerName, others have more fields).

export async function populateMarketplaceFields(data) {
    // Map: data key → HTML input element id
    const fieldMap = {
        listingTitle: 'listingTitleInput',
        shopUrl: 'shopUrlInput',
        sellerName: 'sellerNameInput',
        listingPrice: 'listingPriceInput',
        listingCurrency: 'listingCurrencyInput',
        sellerRating: 'sellerRatingInput',
        discount: 'discountInput'
    };

    let filledCount = 0;

    for (const [key, inputId] of Object.entries(fieldMap)) {
        const input = document.getElementById(inputId);
        const value = data[key];

        // Skip if the input doesn't exist (hidden for this platform) or value is empty
        if (!input || value === undefined || value === null || value === '') continue;

        input.value = value;
        input.dispatchEvent(new Event('input')); // trigger validation / word counters
        filledCount++;
        console.log(`[Fill] "${inputId}" = "${value}"`);
    }

    // sellerCountry is a dropdown, not a plain text input — handle separately
    if (data.sellerCountry) {
        const matched = await autoSelectDropdownByName(DROPDOWN_TYPES.SELLER_COUNTRY, data.sellerCountry);
        if (matched) filledCount++;
    }

    console.log(`[Fill] ${filledCount} field(s) populated.`);
    return filledCount;
}


// ── Main entry point ──────────────────────────────────────
// Called by popup.js for EVERY marketplace platform (Facebook Marketplace,
// eBay, Amazon, Meta Ads, and any future ones you add).

export async function autoFillMarketplaceFromAI() {
    try {
        console.log('[Marketplace] Starting auto-fill...');

        // ── Step 1: DOM Scraper ──────────────────────────────
        // Runs CSS selectors defined in marketplace-selectors.json against the live page.
        // Returns an empty object if no config exists for this URL (graceful no-op).

        let domData = {};
        let matchedDomain = null;

        try {
            const domResult = await scrapeMarketplacePage();
            domData = domResult.scraped || {};
            matchedDomain = domResult.matchedDomain;
            console.log('[Marketplace] DOM scrape result:', domData);
        } catch (err) {
            console.warn('[Marketplace] DOM scraper failed.', err.message);
        }

        // ── Step 2: Merge & Normalize ────────────────────────
        // Normalize price: strip symbol, remove thousand-separator commas
        const rawPrice = domData.price || '';
        const numericPrice = rawPrice
            .replace(/^[₹$€£¥₩₺₽\s]+/, '') // strip leading currency symbol
            .replace(/,/g, '')               // remove comma separators (e.g. "1,200" → "1200")
            .trim();

        // Normalize currency: extract symbol from price string → convert to ISO code
        const rawSymbol = (rawPrice.match(/^([₹$€£¥₩₺₽]+)/) || [])[1]
            || domData.currency
            || '';
        const isoCode = symbolToISO(rawSymbol);

        // Normalize rating: extract the numeric part (e.g. "3.9 out of 5 stars" → "3.9")
        const rawRating = domData.sellerRating || '';
        const ratingMatch = String(rawRating).match(/([0-5](?:\.\d+)?)/);
        const parsedRating = ratingMatch ? ratingMatch[1] : '';

        // Clean the seller profile URL
        const rawShopUrl = domData.sellerUrl || '';

        const merged = {
            listingTitle: domData.title || '',
            shopUrl: cleanProfileUrl(rawShopUrl),
            sellerName: domData.sellerName || '',
            listingPrice: numericPrice,
            listingCurrency: isoCode,
            sellerRating: parsedRating,
            sellerCountry: domData.location || '',
            discount: domData.discount || '',
            libraryId: domData.libraryId || ''
        };

        console.log('[Marketplace] Final merged data:', merged);

        // If there's a library ID, construct the clean unique Ad Library URL and update the infringing URL field
        if (merged.libraryId) {
            const cleanUrl = `https://www.facebook.com/ads/library/?id=${merged.libraryId}`;
            const infringingInput = document.getElementById('currentInfringingUrlInput');
            if (infringingInput) {
                infringingInput.value = cleanUrl;
                infringingInput.dispatchEvent(new Event('input'));
                console.log(`[Marketplace] Infringing/Linking URL updated with Library ID: ${cleanUrl}`);
            }
        }

        // ── Step 3: Fill the form ────────────────────────────
        // populateMarketplaceFields safely skips inputs that don't exist in the DOM,
        // so this one call works for all marketplace platforms without any branching.

        const filledCount = await populateMarketplaceFields(merged);
        console.log(`[Marketplace] Done — ${filledCount} field(s) filled. (Source: ${matchedDomain || 'DOM Scraper'})`);

        return { success: true, data: merged };

    } catch (err) {
        console.error('[Marketplace] Auto-fill failed:', err);
        return { success: false, error: err.message };
    }
}
