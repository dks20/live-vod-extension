// ============================================================
// aiExtractor.js — Hybrid Marketplace Data Extractor
//
// Strategy:
//  1. DOM Scraping (via domScraper.js)
//     — Runs first. Uses config-defined CSS selectors from
//       scrapers/marketplace-selectors.json to extract data
//       directly from the page DOM. Fast and 100% accurate.
//
//  2. AI Extraction (via local AI API)
//     — Runs second, for any fields the DOM scraper missed.
//       Also handles unstructured text fields (like description).
//
//  3. Merge + Populate
//     — DOM values take priority. AI fills in the gaps.
//     — Final merged result populates the extension form.
// ============================================================

import { scrapeMarketplacePage } from './domScraper.js';
import { autoSelectDropdownByName } from './dropdowns.js';
import { DROPDOWN_TYPES } from '../config.js';

// ── Currency Symbol → ISO 4217 Code Map ───────────────────
// Used to convert scraped symbols like ₹ / $ / € into proper ISO codes.
// Add more here as you expand to other marketplaces.
const CURRENCY_SYMBOL_TO_ISO = {
    '₹': 'INR',  // Indian Rupee
    '$': 'USD',  // US Dollar
    '€': 'EUR',  // Euro
    '£': 'GBP',  // British Pound
    '¥': 'JPY',  // Japanese Yen / Chinese Yuan
    '₩': 'KRW',  // South Korean Won
    '₺': 'TRY',  // Turkish Lira
    '₽': 'RUB',  // Russian Ruble
    'A$': 'AUD', // Australian Dollar
    'C$': 'CAD', // Canadian Dollar
    'S$': 'SGD', // Singapore Dollar
    'د.إ': 'AED', // UAE Dirham
    'R': 'ZAR',  // South African Rand
    'R$': 'BRL', // Brazilian Real
};

// Converts a symbol like "₹" to ISO code "INR". Returns the symbol as-is if not found.
function symbolToISO(symbol) {
    return CURRENCY_SYMBOL_TO_ISO[symbol] || symbol;
}

// Cleans profile URLs: makes relative URLs absolute and strips query params
function cleanProfileUrl(url) {
    if (!url) return '';
    try {
        // Facebook specific: if relative, make absolute
        if (url.startsWith('/')) {
            url = 'https://www.facebook.com' + url;
        }
        const parsed = new URL(url);
        // Strip query string params like ?product_id=
        return parsed.origin + parsed.pathname;
    } catch (e) {
        return url; // Return as-is if parsing fails
    }
}

// ── AI Server Config ────────────────────────────────────────
// Update these if the AI server address changes.
const AI_API_URL = "http://172.168.3.242:5000/extract";
const AI_API_KEY = "my-secret-key";


// ============================================================
// AI CALL
// Sends page text to the local AI API and returns structured data.
// Only called if the DOM scraper misses some fields.
// ============================================================

async function callAI(pageText) {
    console.log('[AI] Sending page text to AI API...');

    let response;
    try {
        response = await fetch(AI_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': AI_API_KEY
            },
            body: JSON.stringify({ pageText })
        });
    } catch (networkErr) {
        console.warn('[AI] Cannot reach AI server — skipping AI step.', networkErr.message);
        return null; // Not a fatal error — DOM scraper may have enough data
    }

    if (!response.ok) {
        const body = await response.text().catch(() => '');
        console.warn(`[AI] Server returned error ${response.status}: ${body}`);
        return null;
    }

    const result = await response.json();
    console.log('[AI] AI response:', result);
    return result;
}


// ============================================================
// AI PAGE TEXT BUILDER
// Extracts a readable chunk of text from the page to send to AI.
// Runs inside the browser tab via executeScript (self-contained).
// Only used as a fallback when DOM scraper misses critical fields.
// ============================================================

function _buildPageTextInTab() {
    // Find the most relevant container: one that mentions seller info
    // but is NOT the "Today's picks" / "Suggested picks" section.
    const allDivs = [...document.querySelectorAll('div')].filter(d => {
        const text = d.innerText || '';
        return (
            text.includes('Seller information') ||
            text.includes('Seller details') ||
            text.includes('Joined Facebook in')
        ) && !text.includes("Today's picks") && !text.includes("Suggested picks");
    });

    // Pick the smallest div that still has meaningful content (most specific container)
    allDivs.sort((a, b) => a.innerText.length - b.innerText.length);
    const bestDiv = allDivs.find(d => d.innerText.trim().length > 100);

    let pageText = bestDiv ? bestDiv.innerText.trim() : document.body.innerText.slice(0, 5000);

    // Append aria-labels since rating/review info is hidden in them (not visible as text)
    const container = bestDiv || document.body;
    const ariaLabels = [...container.querySelectorAll('[aria-label]')]
        .map(el => el.getAttribute('aria-label').trim())
        .filter(label => label.length > 0 && !/profile picture|profile photo|send|message|share|save|more/i.test(label));

    if (ariaLabels.length > 0) {
        pageText += '\n\nAdditional Metadata:\n' + ariaLabels.join('\n');
    }

    return pageText;
}


// ============================================================
// POPULATE — fills the extension popup form fields
// Maps field names to HTML input element IDs.
// ============================================================

export async function populateMarketplaceFields(data) {
    // Field name → HTML input element ID
    const fieldMap = {
        listingTitle:    'listingTitleInput',
        shopUrl:         'shopUrlInput',
        sellerName:      'sellerNameInput',
        listingPrice:    'listingPriceInput',
        listingCurrency: 'listingCurrencyInput',
        sellerRating:    'sellerRatingInput',
        discount:        'discountInput'
    };

    let filledCount = 0;
    for (const [key, inputId] of Object.entries(fieldMap)) {
        const input = document.getElementById(inputId);
        const value = data[key];
        if (input && value !== undefined && value !== null && value !== '') {
            input.value = value;
            // Trigger input event so any listeners (validation, counters) react
            input.dispatchEvent(new Event('input'));
            filledCount++;
            console.log(`[Fill] "${inputId}" = "${value}"`);
        }
    }

    // Auto-select seller country in the dedicated Seller Country dropdown
    if (data.sellerCountry) {
        const matched = await autoSelectDropdownByName(DROPDOWN_TYPES.SELLER_COUNTRY, data.sellerCountry);
        if (matched) filledCount++;
    }

    console.log(`[Fill] ${filledCount} field(s) populated.`);
    return filledCount;
}


// ============================================================
// MAIN — single entry point called from popup.js
//
// Step 1: DOM scraper runs (fast, accurate, config-driven)
// Step 2: If critical fields are still empty, call AI to fill gaps
// Step 3: Merge results and populate the form
// ============================================================

export async function autoFillMarketplaceFromAI() {
    try {
        console.log('[Scraper] Starting auto-fill...');

        // ── Step 1: DOM Scraper ──────────────────────────────
        let domData = {};
        let matchedDomain = null;

        try {
            const domResult = await scrapeMarketplacePage();
            domData = domResult.scraped || {};
            matchedDomain = domResult.matchedDomain;
            console.log('[Scraper] DOM scrape result:', domData);
        } catch (domErr) {
            console.warn('[Scraper] DOM scraper failed, falling back to AI only.', domErr.message);
        }

        // ── Step 2: AI Fallback (only if fields are missing) ──
        // We call AI only when at least one key field is empty.
        const keyFields = ['title', 'price', 'sellerName'];
        const hasMissingKeyFields = keyFields.some(f => !domData[f]);

        let aiData = null;
        if (hasMissingKeyFields) {
            console.log('[Scraper] Some key fields missing from DOM — calling AI...');

            // Get page text from the tab to send to AI
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab?.id) {
                const injected = await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    func: _buildPageTextInTab
                });
                const pageText = injected?.[0]?.result || '';
                if (pageText) {
                    aiData = await callAI(pageText);
                }
            }
        } else {
            console.log('[Scraper] All key fields found via DOM — skipping AI call.');
        }

        // ── Step 3: Merge — DOM values win, AI fills gaps ────
        // Extract numeric rating (e.g. "3.9" from "3.9 out of 5 stars")
        const rawRating = domData.sellerRating || aiData?.sellerRating || aiData?.rating || '';
        const ratingMatch = String(rawRating).match(/([0-5](?:\.\d+)?)/);
        const parsedRating = ratingMatch ? ratingMatch[1] : '';

        // Normalize price:
        //  - Strip currency symbol from the start (e.g. "₹5,65,000" → "5,65,000")
        //  - Remove commas used as thousand separators (Indian: "5,65,000" → "565000", US: "1,200" → "1200")
        //  - The input is type="number" so it ONLY accepts plain numeric strings — commas will silently fail
        const rawPrice = domData.price || aiData?.price || '';
        const numericPrice = rawPrice
            .replace(/^[₹$€£¥₩₺₽\s]+/, '')   // strip leading currency symbol
            .replace(/,/g, '')                  // remove thousand-separator commas
            .trim();

        // Normalize currency — extract symbol from raw price, then convert to ISO code
        const rawCurrencySymbol = (rawPrice.match(/^([₹$€£¥₩₺₽]+)/) || [])[1]
            || domData.currency
            || aiData?.currency
            || '';
        const isoCode = symbolToISO(rawCurrencySymbol);

        const rawShopUrl = domData.sellerUrl || aiData?.sellerUrl || '';

        const merged = {
            title:           domData.title          || aiData?.title           || '',
            listingTitle:    domData.title          || aiData?.title           || '',
            shopUrl:         cleanProfileUrl(rawShopUrl),
            sellerName:      domData.sellerName     || aiData?.sellerName      || '',
            listingPrice:    numericPrice,
            listingCurrency: isoCode,
            sellerRating:    parsedRating,
            sellerCountry:   domData.location       || aiData?.location        || aiData?.sellerCountry || '',
            discount:        domData.discount       || aiData?.discountPercentage || aiData?.discount || ''
        };

        console.log('[Scraper] Final merged data:', merged);

        // ── Step 4: Fill the form ─────────────────────────────
        const filledCount = await populateMarketplaceFields(merged);
        console.log(`[Scraper] Auto-fill done — ${filledCount} field(s) filled. (Source: ${matchedDomain || 'AI only'})`);

        return { success: true, data: merged };

    } catch (err) {
        console.error('[Scraper] Auto-fill failed:', err);
        return { success: false, error: err.message };
    }
}
