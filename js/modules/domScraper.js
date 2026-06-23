// ============================================================
// domScraper.js — Config-Driven DOM Scraper for Marketplaces
//
// How it works:
//  1. Reads a JSON config file that defines CSS selectors per marketplace domain.
//  2. Matches the current page URL to a config entry.
//  3. Runs the selectors against the live page DOM to extract fields.
//
// Moving to server later:
//  Just change CONFIG_SOURCE below from "local" to "remote"
//  and set REMOTE_CONFIG_URL to your server URL.
//  No other code in this file needs to change.
// ============================================================


// ── Configuration Source ───────────────────────────────────
// Switch to "remote" and set the URL when you have a server.
// "local"  → reads from the bundled scrapers/marketplace-selectors.json
// "remote" → fetches from REMOTE_CONFIG_URL (cached in chrome.storage)

const CONFIG_SOURCE = "local";
const REMOTE_CONFIG_URL = "https://your-server.com/marketplace-selectors.json"; // update when ready

// How long to cache the remote config before re-fetching (in milliseconds)
const REMOTE_CACHE_DURATION_MS = 6 * 60 * 60 * 1000; // 6 hours


// ── Load Config ────────────────────────────────────────────
// Returns the full selector config object.
// Local: reads from the bundled JSON file.
// Remote: fetches from server (with local cache fallback).

async function loadSelectorConfig() {
    if (CONFIG_SOURCE === "local") {
        // Read the bundled JSON file — path is relative to the extension root
        const url = chrome.runtime.getURL("scrapers/marketplace-selectors.json");
        const response = await fetch(url);
        return await response.json();
    }

    // ── Remote mode: check cache first ──
    const cached = await chrome.storage.local.get(["selectorConfig", "selectorConfigFetchedAt"]);
    const now = Date.now();
    const isCacheValid = cached.selectorConfig &&
                         cached.selectorConfigFetchedAt &&
                         (now - cached.selectorConfigFetchedAt) < REMOTE_CACHE_DURATION_MS;

    if (isCacheValid) {
        console.log("[DomScraper] Using cached remote config.");
        return cached.selectorConfig;
    }

    // Cache is stale or missing — fetch from server
    try {
        console.log("[DomScraper] Fetching fresh remote config from server...");
        const response = await fetch(REMOTE_CONFIG_URL);
        const config = await response.json();

        // Save to cache
        await chrome.storage.local.set({
            selectorConfig: config,
            selectorConfigFetchedAt: now
        });
        return config;

    } catch (err) {
        console.warn("[DomScraper] Remote fetch failed. Using stale cache if available.", err.message);
        // Fall back to stale cache if server is down
        return cached.selectorConfig || null;
    }
}


// ── Match Domain to Config ─────────────────────────────────
// Finds the right config entry for the current page URL.
// Config keys are domain patterns like "facebook.com/marketplace".

function findConfigForUrl(config, pageUrl) {
    // Loop through each key in the config and check if it appears in the page URL
    for (const domainKey of Object.keys(config)) {
        // Skip comment/readme keys that start with underscore
        if (domainKey.startsWith("_")) continue;

        if (pageUrl.includes(domainKey)) {
            return { matchedDomain: domainKey, rules: config[domainKey] };
        }
    }
    return null; // No matching config found for this URL
}


// ── Field Extractor ────────────────────────────────────────
// Reads a single field definition from the config and extracts the value from the DOM.
// This runs inside the popup context (not injected into the page).

function extractField(fieldName, fieldConfig, domDocument) {
    // "derived" fields are calculated from other fields, not directly from DOM
    if (fieldConfig.derived_from) return null; // handled separately after all fields are extracted

    const { selector, attribute, skip_values, contains_text, extract_after, extract_regex, regex_match } = fieldConfig;

    // Get all matching elements for this CSS selector
    const elements = [...domDocument.querySelectorAll(selector)];

    for (const el of elements) {
        // Get the value — either a standard attribute or innerText
        let value = attribute === "innerText"
            ? (el.innerText || "").trim()
            : (el.getAttribute(attribute) || "").trim();

        if (!value) continue;

        // Filter: skip this element if its value is in the "skip_values" list
        if (skip_values && skip_values.includes(value)) continue;

        // Filter: only keep elements whose text contains a specific phrase
        if (contains_text && !value.includes(contains_text)) continue;

        // Filter: only keep elements whose text matches a regex pattern
        if (regex_match && !new RegExp(regex_match).test(value)) continue;

        // Transform: extract only the part after a specific word
        if (extract_after) {
            const idx = value.indexOf(extract_after);
            if (idx !== -1) value = value.slice(idx + extract_after.length).trim();
        }

        // Transform: extract a specific pattern from the full string using regex
        if (extract_regex) {
            const match = value.match(new RegExp(extract_regex));
            if (match) value = match[1];
        }

        // Return the first valid value found
        if (value) return value;
    }

    return ""; // Nothing found for this field
}


// ── Main Scraper ───────────────────────────────────────────
// This is the function to call from the extension popup.
// It runs INSIDE the extension popup context but scrapes via chrome.scripting.executeScript.

export async function scrapeMarketplacePage() {
    // 1. Get the current active tab URL
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("[DomScraper] No active tab found.");

    const pageUrl = tab.url || "";

    // 2. Load the selector config (local file or remote server)
    const config = await loadSelectorConfig();
    if (!config) throw new Error("[DomScraper] Could not load selector config.");

    // 3. Find the matching rules for this URL
    const match = findConfigForUrl(config, pageUrl);
    if (!match) {
        console.warn(`[DomScraper] No scraping rules found for: ${pageUrl}`);
        return { scraped: {}, matchedDomain: null };
    }

    console.log(`[DomScraper] Found config for: "${match.matchedDomain}"`);

    // 4. Inject a minimal function into the tab to extract field values using the rules
    //    We send the rules as a parameter so the tab doesn't need to load any files.
    const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: _runSelectorsInPage,         // the injected function (defined below)
        args: [match.rules]                // pass the config rules as an argument
    });

    const scraped = results?.[0]?.result || {};
    console.log("[DomScraper] Scraped fields:", scraped);

    return { scraped, matchedDomain: match.matchedDomain };
}


// ── Page-Injected Scraper Function ─────────────────────────
// This function is injected into the actual browser tab via executeScript.
// It cannot use imports or external variables — must be fully self-contained.
// The `rules` object is passed in as an argument from the popup.

function _runSelectorsInPage(rules) {
    const result = {};
    const doc = document;

    for (const [fieldName, fieldConfig] of Object.entries(rules)) {
        // Skip comment/readme keys
        if (fieldName.startsWith("_")) continue;
        // Skip derived fields — calculated after the loop
        if (fieldConfig.derived_from) continue;

        const { selector, attribute, skip_values = [], contains_text, extract_after, extract_regex, regex_match } = fieldConfig;

        const elements = [...doc.querySelectorAll(selector)];
        let found = "";

        for (const el of elements) {
            // Skip elements that are hidden in SPAs (like old cached Facebook views)
            const isVisible = el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0;
            if (!isVisible) continue;

            let value = attribute === "innerText"
                ? (el.innerText || "").trim()
                : (el.getAttribute(attribute) || "").trim();

            if (!value) continue;
            if (skip_values.includes(value)) continue;
            if (contains_text && !value.includes(contains_text)) continue;
            if (regex_match && !new RegExp(regex_match).test(value)) continue;

            if (extract_after) {
                const idx = value.indexOf(extract_after);
                if (idx !== -1) value = value.slice(idx + extract_after.length).trim();
            }

            if (extract_regex) {
                const match = value.match(new RegExp(extract_regex));
                if (match) value = match[1];
            }

            if (value) { found = value; break; }
        }

        result[fieldName] = found;
    }

    // Handle derived fields (e.g. currency = first character of price)
    for (const [fieldName, fieldConfig] of Object.entries(rules)) {
        if (fieldName.startsWith("_")) continue;
        if (!fieldConfig.derived_from) continue;

        const sourceValue = result[fieldConfig.derived_from] || "";

        if (fieldConfig.derived_how === "first_character") {
            result[fieldName] = sourceValue.charAt(0);
        }
    }

    return result;
}
