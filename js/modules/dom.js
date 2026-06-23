// ============================================================
// dom.js — All DOM interaction for the popup lives here.
//
// Instead of touching the DOM directly in popup.js, everything
// goes through this module. That keeps things organised and easy
// to debug when the UI behaves unexpectedly.
// ============================================================

import {
    PLATFORMS,
    ELEMENT_IDS,
    isSocialPlatform,
    isMarketplacePlatform,
    getPlatformConfig,
    setCapturedScreenshot,
    getCurrentPlatform
} from '../config.js';



import { clearDropdownSelection } from './dropdowns.js';


import {
    displayErrorMessage as showError,
    displaySuccessMessage as showSuccess
} from '../utils/ui.js';

import { exportFailedJobsToCSV } from '../utils/csvExport.js';
import { deleteJob, getAllJobs } from '../utils/storage.js';


// ============================================================
// CACHED ELEMENT REFERENCES
// Grab DOM elements once at startup so we aren't calling
// getElementById repeatedly throughout the code.
// ============================================================

export const elements = {
    refreshUrlsBtn: document.getElementById("refreshUrlsBtn"),
    infringingUrlContainer: document.getElementById("infringingUrlContainer"),
    currentInfringingUrlInput: document.getElementById("currentInfringingUrlInput"),
    sourceUrlContainer: document.getElementById("sourceUrlContainer"),
    currentSourceUrlInput: document.getElementById("currentSourceUrlInput"),
    editSourceUrlBtn: document.getElementById("editSourceUrlBtn"),
    m3u8UrlContainer: document.getElementById("m3u8UrlContainer"),
    currentM3u8UrlInput: document.getElementById("currentM3u8UrlInput"),
    editM3u8UrlBtn: document.getElementById("editM3u8UrlBtn"),
    extraSourceUrlsInput: document.getElementById("extraSourceUrlsInput"),
    sendToMediaScan: document.getElementById("sendToMediaScan"),
    websiteLanguage: document.getElementById("websiteLanguage"),
    clearCurrentUrlBtn: document.getElementById("clearCurrentUrlBtn"),
    screenshotSection: document.getElementById("screenshotSection"),
    socialUrlSection: document.getElementById("social-url-section"),
    socialUrlList: document.getElementById("social-url-list"),
    toggle: document.getElementById("uploadToggle"),
    toggleLabel: document.getElementById("toggle-label"),
    liveVodToggle: document.getElementById("liveVodToggle"),
    liveVodLabel: document.getElementById("liveVodLabel"),
    liveVodContainer: document.getElementById("liveVodContainer"),
    recordBtn: document.getElementById("recordBtn"),
    recordStreamBtn: document.getElementById("recordStreamBtn"),
    streamDurationInput: document.getElementById("streamDurationInput"),
    recordStreamContainer: document.getElementById("recordStreamContainer"),
    scanPageSection: document.getElementById("scan-page-section"),
    scanPageBtn: document.getElementById("scanPageBtn"),
    urlCaptureSection: document.getElementById("url-capture-section"),
    formSection: document.getElementById("form-section"),
};


// ============================================================
// BASIC SHOW / HIDE HELPERS
// Simple utilities used everywhere — pass an array of element IDs.
// ============================================================

// Hide a list of elements by their IDs
export const hideElements = (ids) => {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = "none";
    });
};

// Show a list of elements by their IDs
export const showElements = (ids) => {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = "block";
    });
};

// Hide the PARENT wrapper of each element (useful for label + input pairs)
export const hideParentElements = (ids) => {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el?.parentElement) el.parentElement.style.display = "none";
    });
};

// Show the PARENT wrapper of each element
export const showParentElements = (ids) => {
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el?.parentElement) el.parentElement.style.display = "block";
    });
};

// Show or hide a dropdown group and mark it required/optional.
// `selector` is a CSS selector like `[data-dropdown="client"]`.
export const toggleGroupDisplay = (selector, visible, required = null) => {
    const group = document.querySelector(selector);
    if (!group) return;

    // The wrapper holds both the label and the input — hide/show the whole thing
    const wrapper = group.closest(".input-group");
    if (wrapper) wrapper.style.display = visible ? "block" : "none";

    const input = group.querySelector("input");
    const asterisk = wrapper?.querySelector("label span"); // the red * in the label

    if (required !== null && input) {
        if (selector.includes('tvChannel')) {
            console.log(`📺 toggling TV Channels: required=${required}, visible=${visible}`);
        }
        // Mark the input required/optional and show/hide the red asterisk
        required ? input.setAttribute("required", "true") : input.removeAttribute("required");
        if (asterisk) asterisk.style.display = required ? "inline" : "none";
    }
};


// ============================================================
// DISPLAY UI
// This is the main function that controls what the popup looks
// like for each platform. It reads the platform's config and
// shows/hides the right sections, labels, and dropdowns.
// ============================================================

export function displayUi(platform, currentUrl = "") {
    console.log(`🎨 displayUi → platform: ${platform}`);

    // Get the UI config for this platform (defined in platforms.js)
    const config = getPlatformConfig(platform);
    if (!config?.ui) {
        console.error(`No UI config found for platform: ${platform}`);
        return;
    }

    const ui = config.ui;

    _applyLayoutSections(ui);           // Step 1: show/hide main layout sections
    _applyTextInputs(ui, platform);      // Step 2: show/hide sports and social text inputs
    _applyMarketplaceFields(ui);         // Step 3: show/hide marketplace-specific fields

    // Step 4: record button — only visible on LIVE sports
    const recordBtn = document.getElementById("recordBtn");
    if (recordBtn) recordBtn.style.display = ui.showRecordBtn ? "flex" : "none";

    _applyDropdowns(ui);                 // Step 5: configure each dropdown (visible + required)
    _applyLabelsAndUrl(ui, currentUrl);  // Step 6: set labels, URL field, and submit button
    reorderDropdowns();                  // Step 7: sort dropdowns so mandatory ones are on top

    console.log(`✅ UI ready for: ${platform}`);
}


// --- Step 1: Main layout sections ---
// Decides between: batch (social) view, single-URL (marketplace), or sports view
function _applyLayoutSections(ui) {
    const ddlDomainBtn = document.getElementById("ddlDomainBtn");

    if (ui.showBatchUrlSection) {
        // Social platforms: show the URL list and batch input area
        hideElements(["screenshotSection", "sourceUrlContainer", "m3u8UrlContainer", "refreshUrlsBtn", "editSourceUrlBtn", "editM3u8UrlBtn", "clearCurrentUrlBtn", "recordBtn"]);
        if (ddlDomainBtn) ddlDomainBtn.style.display = "none";
        showElements(["url-capture-section", "form-section", "social-url-section", "infringingUrlContainer"]);
    } else {
        // Single-URL mode: hide the social list
        hideElements(["social-url-section"]);
        showElements([ELEMENT_IDS.URL_CAPTURE_SECTION, ELEMENT_IDS.FORM_SECTION, "screenshotSection"]);

        if (ui.showGetUrlsBtn) {
            // Sports: show all 3 URL containers, refresh/sync button, and related action buttons
            showElements(["infringingUrlContainer", "sourceUrlContainer", "m3u8UrlContainer", "refreshUrlsBtn", "editSourceUrlBtn", "editM3u8UrlBtn"]);
            if (ddlDomainBtn) ddlDomainBtn.style.display = "inline-block";
        } else {
            // Marketplace: show the single URL input, hide sports inputs, refresh, and edit buttons
            hideElements(["sourceUrlContainer", "m3u8UrlContainer", "refreshUrlsBtn", "editSourceUrlBtn", "editM3u8UrlBtn"]);
            if (ddlDomainBtn) ddlDomainBtn.style.display = "none";
            showElements(["infringingUrlContainer"]);
        }
    }
}

// --- Step 2: Sports and Social text input rows ---
// Extra text boxes (note, batting app, DDL fields) only exist for sports, but Season + Episode is shown on both sports and social.
function _applyTextInputs(ui, platform) {
    const sportsOnlyInputs = ["noteInput", "battingAppInput", "ddlInput1", "ddlInput2", "ddlInput3"];
    const seasonEpisodeRow = document.getElementById("seasonEpisodeRow");
    if (ui.showTextInputParents) {
        showParentElements(sportsOnlyInputs);
    } else {
        hideParentElements(sportsOnlyInputs);
    }

    // Show Season + Episode row for both Sports and Social (everything except Marketplace)
    if (seasonEpisodeRow) {
        const isMarketplace = isMarketplacePlatform(platform);
        seasonEpisodeRow.style.display = isMarketplace ? "none" : "flex";
    }
}

// --- Step 3: Marketplace-specific fields ---
// Shows/hides the marketplace fields grid and marks which inputs are required.
function _applyMarketplaceFields(ui) {
    const gridEl = document.getElementById("marketplaceFieldsGrid");
    if (!gridEl) return;

    // All marketplace text inputs, with a flag to mark whether each is required
    const inputs = [
        { id: 'listingTitleInput', required: true },
        { id: 'sellerNameInput', required: true },
        { id: 'shopUrlInput', required: true },
        { id: 'listingPriceInput', required: true },
        { id: 'listingCurrencyInput', required: true },
        { id: 'sellerRatingInput', required: false },
        { id: 'discountInput', required: false } // sellerCountry is a dropdown, not a text input
    ];

    if (ui.showMarketplaceFields) {
        gridEl.style.display = "grid";
        inputs.forEach(({ id, required }) => {
            const el = document.getElementById(id);
            if (!el) return;
            required ? el.setAttribute("required", "true") : el.removeAttribute("required");
        });
    } else {
        gridEl.style.display = "none";
        inputs.forEach(({ id }) => {
            document.getElementById(id)?.removeAttribute("required");
        });
    }
}


// --- Step 5: Dropdowns ---
// The config defines each dropdown as [visible, required].
// We iterate and apply visibility + required state for all of them.
function _applyDropdowns(ui) {
    Object.entries(ui.dropdowns).forEach(([key, [visible, required]]) => {
        toggleGroupDisplay(`[data-dropdown="${key}"]`, visible, required);
    });
}

// --- Step 6: Labels and URL field ---
// Update the URL input label, pre-fill the URL, and set the submit button text
function _applyLabelsAndUrl(ui, currentUrl) {
    // Pre-fill the infringing/listing URL with the current tab's URL
    if (elements.currentInfringingUrlInput) {
        elements.currentInfringingUrlInput.value = currentUrl || "Not Found";
    }

    // Update the submit button label (e.g. "Send to Mediascan" vs "Send all to Mediascan")
    const submitBtn = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
    if (submitBtn) {
        submitBtn.style.display = "block";
        submitBtn.textContent = ui.submitButtonText;
    }

    // Update the URL field label (e.g. "Source URL", "Listing URL", "Linking URL")
    const srcLabel = document.querySelector('label[for="currentInfringingUrlInput"]');
    if (srcLabel) {
        srcLabel.innerHTML = `${ui.urlInputLabel}<span style="color: red;">*</span>`;
    }
}


// ============================================================
// DROPDOWN REORDERING
// Keeps mandatory dropdowns in the top grid and optional ones
// in the collapsible section below. Called after every UI change.
// ============================================================

export function reorderDropdowns() {
    const mainGrid = document.getElementById('dropdown-grid');
    const nonMandatoryGrid = document.getElementById('non-mandatory-grid');
    const nonMandatorySection = document.getElementById('non-mandatory-section');

    if (!mainGrid || !nonMandatoryGrid || !nonMandatorySection) {
        console.warn('⚠️ reorderDropdowns: grid containers not found in DOM');
        return;
    }

    // Move each dropdown into the right grid based on its required state.
    // Dropdowns inside #marketplaceFieldsGrid are managed separately and skipped here.
    const marketplaceGrid = document.getElementById('marketplaceFieldsGrid');
    document.querySelectorAll('.dropdown-container').forEach(container => {
        const inputGroup = container.closest('.input-group');
        if (!inputGroup) return;

        // Skip dropdowns that belong to the marketplace fields grid
        if (marketplaceGrid?.contains(inputGroup)) return;

        const input = container.querySelector('input');
        const isRequired = input?.hasAttribute('required');

        if (isRequired) {
            if (inputGroup.parentElement !== mainGrid) mainGrid.appendChild(inputGroup);
        } else {
            if (inputGroup.parentElement !== nonMandatoryGrid) nonMandatoryGrid.appendChild(inputGroup);
        }
    });

    // Hide the optional section if none of its children are visible
    const visibleOptional = Array.from(nonMandatoryGrid.children).filter(c => c.style.display !== 'none');
    nonMandatorySection.style.display = visibleOptional.length > 0 ? 'block' : 'none';
}


// ============================================================
// TEXTAREA AUTO-RESIZE
// Grows/shrinks the textarea height to fit the number of lines.
// ============================================================

export function adjustTextareaRows(textarea, minRows = 1, maxRows = 3) {
    if (!textarea) return;
    // Count non-blank lines
    const lineCount = (textarea.value || '').split("\n").filter(l => l.trim().length > 0).length;
    // Clamp between min and max
    textarea.rows = Math.min(maxRows, Math.max(minRows, lineCount || 1));
}


// ============================================================
// SUBMIT BUTTON VISIBILITY
// The "Send to Mediascan" button should only appear once every
// URL in the list has been checked — not before.
// ============================================================

export function toggleMediaScanButton(total, checked) {
    const btn = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
    if (!btn) {
        console.warn('⚠️ toggleMediaScanButton: submit button not found');
        return;
    }

    // Only show when all URLs are verified
    btn.style.display = (total > 0 && total === checked) ? 'block' : 'none';
    btn.textContent = "Send to Mediascan";
}


// ============================================================
// URL COUNTER BAR
// Shows "Total / Checked / Pending / Failed" above the URL list.
// Clicking "Failed" exports those jobs to CSV and removes them.
// ============================================================

export function updateUrlCounts(total, pending, checked, failed, callbacks = {}) {
    // Create the counter bar if it doesn't exist yet
    let bar = document.getElementById("urlCountBox");
    if (!bar) {
        bar = document.createElement("div");
        bar.id = "urlCountBox";
        bar.style.cssText = `margin-bottom: 6px; font-size: 13px; font-weight: 650; color: #ffffff;`;

        // Insert it just above the URL list
        if (elements.socialUrlList?.parentNode) {
            elements.socialUrlList.parentNode.insertBefore(bar, elements.socialUrlList);
        } else {
            console.warn('⚠️ updateUrlCounts: socialUrlList not found');
        }
    }

    // Render the summary — "Failed" becomes a clickable link when > 0
    bar.innerHTML = `
        Total: ${total} |
        Checked: <span style="color:#28a745;">${checked}</span> |
        Pending: <span style="color:#ffc107;">${pending}</span> |
        Failed: ${failed > 0
            ? `<span id="failedCount" style="color:#c30010; cursor:pointer; text-decoration:underline;">${failed}</span>`
            : `<span style="color:#c30010;">${failed}</span>`
        }
    `;

    // Wire up the click handler on the Failed count
    if (failed > 0) {
        document.getElementById("failedCount")?.addEventListener("click", async () => {
            await _handleFailedJobsClick(total, pending, checked, callbacks);
        });
    }
}

// Handles exporting + removing failed jobs when the user clicks "Failed"
async function _handleFailedJobsClick(total, pending, checked, callbacks) {
    try {
        const { allJobs = [], exportFailedJobsToCSV, deleteJob, getCurrentPlatform, showError } = callbacks;
        const platform = getCurrentPlatform?.() || 'vod';
        const failedJobs = allJobs.filter(job => job.status === "failed");

        if (!failedJobs.length) {
            showError?.("No failed URLs found.", 2000);
            return;
        }

        // Download failed jobs as a CSV file
        exportFailedJobsToCSV?.(failedJobs, callbacks);

        // Remove each failed job from the database
        for (const job of failedJobs) {
            console.log("🗑️ Removing failed job:", job.url);
            await deleteJob?.(job.url, platform);
        }

        // Refresh the counter to show 0 failed
        updateUrlCounts(total, pending, checked, 0, callbacks);
    } catch (err) {
        console.error("❌ Error processing failed jobs:", err);
        callbacks.showError?.("Couldn't load failed URLs.", 2000);
    }
}


// ============================================================
// DDL DOMAIN EXTRACTION
// Lets the user auto-fill DDL Index 1 from the infringing URL's domain.
// Only used on sports platforms.
// ============================================================

export function initializeDDLDomainExtraction() {
    const ddlBtn = document.getElementById("ddlDomainBtn");
    const ddlInput1 = document.getElementById("ddlInput1");
    const infringingUrlInput = document.getElementById("currentInfringingUrlInput");

    if (!ddlBtn || !ddlInput1 || !infringingUrlInput) {
        console.warn("⚠️ DDL domain extraction elements not found");
        return;
    }

    console.log("🔧 Setting up DDL domain extraction...");

    // Pull just the protocol + hostname from a URL (e.g. "https://example.com")
    function extractDomain(url) {
        try {
            const normalized = url.trim().startsWith('http') ? url.trim() : 'https://' + url.trim();
            const { protocol, hostname } = new URL(normalized);
            const domain = `${protocol}//${hostname}`;
            console.log(`🌐 Extracted domain: ${domain}`);
            return domain;
        } catch {
            console.error("❌ Could not parse URL:", url);
            return "";
        }
    }

    // Show the button only when there is a usable URL in the input
    function updateButtonVisibility() {
        const url = infringingUrlInput.value.trim();
        const invalid = ["", "Loading...", "Unable to fetch", "Error fetching URLs"];
        ddlBtn.style.display = invalid.includes(url) ? "none" : "inline-block";
    }

    // On button click: extract the domain and put it into DDL Index 1
    function fillDomainFromUrl() {
        const url = infringingUrlInput.value.trim();
        if (!url) { showError("No infringing URL to extract from"); return; }

        const domain = extractDomain(url);
        if (domain) {
            ddlInput1.value = domain;
            console.log(`✅ Domain filled: ${domain}`);
            showSuccess("Domain extracted successfully!");
        } else {
            showError("Could not extract domain from the URL");
        }
    }

    ddlBtn.addEventListener("click", fillDomainFromUrl);
    infringingUrlInput.addEventListener("input", updateButtonVisibility);

    // Also watch for programmatic value changes (e.g. auto-fill from tab URL)
    new MutationObserver(updateButtonVisibility).observe(infringingUrlInput, {
        attributes: true,
        attributeFilter: ['value']
    });

    updateButtonVisibility(); // set correct state on load
}


// ============================================================
// DDL INDEX 1 SYNC
// Keeps DDL Index 1 in sync with the Source URL field.
// It only fills in when BOTH the source URL and M3U8 URL are valid.
// ============================================================

export function syncDDLIndex1WithSourceUrls() {
    const ddlInput1 = document.getElementById("ddlInput1");
    if (!ddlInput1) return;

    const m3u8 = elements.currentM3u8UrlInput?.value?.trim() || "";
    const source = (elements.currentSourceUrlInput?.value || '')
        .split("\n").map(s => s.trim()).find(Boolean) || '';

    // Placeholder values that mean "nothing useful here"
    const badValues = ["No iframe URLs found", "No iframe or stream URLs found", "Loading...", "Error fetching URLs", "No HLS URLs found"];

    const sourceOk = source && !badValues.includes(source);
    const m3u8Ok = m3u8 && !badValues.includes(m3u8);

    if (sourceOk && m3u8Ok) {
        ddlInput1.value = source;
        console.log("[SYNC] DDL Index 1 ←", source);
    } else {
        ddlInput1.value = "";
        console.log("[SYNC] DDL Index 1 cleared — needs both source and M3U8");
    }
}


// ============================================================
// URL LIST RENDERER
// Draws the list of saved URLs (pending only) inside the popup.
// Also updates the counter bar and submit button state.
// ============================================================

export async function populateSocialUrlList(urls = [], platform = "youtube") {
    const box = elements.socialUrlList;
    box.innerHTML = "";
    document.getElementById('url-capture-section').style.display = "none";

    // Bundle everything the counter bar's callbacks need
    const counterCallbacks = {
        allJobs: urls,
        exportFailedJobsToCSV,
        deleteJob,
        getCurrentPlatform,
        showError,
        showSuccess
    };

    // Nothing saved yet
    if (!urls.length) {
        box.innerHTML = `<p style="padding:8px;text-align:center;color:#666666;">No URLs saved yet.</p>`;
        updateUrlCounts(0, 0, 0, 0, counterCallbacks);
        return;
    }

    // Count each status type
    let pendingCount = 0, checkedCount = 0, failedCount = 0;
    urls.forEach(item => {
        if (item.status === "pending") pendingCount++;
        if (item.checked) checkedCount++;
        if (item.status === "failed") failedCount++;
    });

    const total = urls.length;
    const pendingUrls = urls.filter(item => item.status === "pending");

    // All done — nothing left to show
    if (!pendingUrls.length) {
        box.innerHTML = `<p style="padding:8px;text-align:center;color:#777;">No pending URLs.</p>`;
        updateUrlCounts(total, pendingCount, checkedCount, failedCount, counterCallbacks);
        return;
    }

    // Small spacer at the top of the list
    const spacer = document.createElement("div");
    spacer.innerHTML = "<br>";
    spacer.style.minHeight = "10px";
    spacer.contentEditable = true;
    box.appendChild(spacer);

    // Render one row per pending URL
    pendingUrls.forEach(item => {
        const row = _buildUrlRow(item, platform);
        box.appendChild(row);
    });

    // Allow right-click on the box to focus it (for keyboard shortcuts)
    box.addEventListener("contextmenu", (e) => {
        if (e.target === box || e.target === spacer) box.focus();
    });

    updateUrlCounts(total, pendingCount, checkedCount, failedCount, counterCallbacks);
    toggleMediaScanButton(total, checkedCount);
}

// Builds a single URL row with a link, "New" tag, and delete button
function _buildUrlRow(item, platform) {
    const { url, status, checked } = item;

    const row = document.createElement("div");
    row.style.cssText = `
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 6px 8px;
        border-bottom: 1px solid #eee;
        font-size: 12px;
    `;

    // Clickable URL — truncated if too long, opens in new tab
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.title = url;
    link.rel = "noopener noreferrer";
    link.textContent = url.length > 60 ? url.slice(0, 60) + "..." : url;
    link.style.cssText = `color: #007bff; text-decoration: none; flex: 1; word-break: break-all; cursor: pointer;`;
    link.addEventListener("click", (e) => { e.preventDefault(); chrome.tabs.create({ url }); });

    // Status area (holds the "New" badge)
    const statusArea = document.createElement("div");
    statusArea.style.cssText = "display: flex; align-items: center; gap: 4px;";

    // "New" badge for fresh, unchecked URLs
    if (status === "pending" && !checked) {
        const badge = document.createElement("span");
        badge.textContent = "New";
        badge.style.cssText = `
            background: #007bff; color: white; padding: 1px 4px; margin-right: 5px;
            border-radius: 3px; font-size: 10px; font-weight: 700; border: 1px solid #000;
        `;
        statusArea.appendChild(badge);
    }

    // Delete button — asks for confirmation, then removes from DB and re-renders
    const delBtn = document.createElement("button");
    delBtn.textContent = "X";
    delBtn.style.cssText = `
        width: 17px; height: 17px; background-color: #000; border: none; color: #fff;
        font-size: 9px; font-weight: 650; padding: 0px 4px; border-radius: 50px; cursor: default;
    `;
    delBtn.onmouseover = () => (delBtn.style.transform = "scale(1.2)");
    delBtn.onmouseout = () => (delBtn.style.transform = "scale(1)");
    delBtn.onclick = async () => {
        if (!confirm("Delete this URL?")) return;
        try {
            await deleteJob(url, platform);
            const updated = await getAllJobs(platform);
            populateSocialUrlList(updated, platform);
        } catch (err) {
            console.error("❌ Error deleting job:", err);
            alert("Failed to delete. Check console for details.");
        }
    };

    row.append(link, statusArea, delBtn);
    return row;
}

/**
 * Clear all inputs, screenshots, and selections from the form.
 * Decoupled from capture and form modules via options callbacks.
 * @param {Object} options - Callbacks for modules with circular dependencies
 * @param {Function} [options.onSetupKeywordDefault] - Callback to restore keyword default
 */
export function clearFormInputs(options = {}) {
    const { onSetupKeywordDefault } = options;

    // Clear the screenshot preview and state
    setCapturedScreenshot(null);
    const img = document.getElementById("screenshotPreview");
    if (img) {
        img.src = "";
        img.style.display = "none";
    }
    console.log("🗑️ Screenshot cleared");

    if (elements.currentSourceUrlInput) elements.currentSourceUrlInput.value = '';
    if (elements.currentM3u8UrlInput) elements.currentM3u8UrlInput.value = '';
    if (elements.extraSourceUrlsInput) elements.extraSourceUrlsInput.value = '';

    const marketplaceFields = [
        'listingTitleInput',
        'sellerNameInput',
        'shopUrlInput',
        'listingPriceInput',
        'listingCurrencyInput',
        'sellerRatingInput',
        'discountInput'
    ];
    marketplaceFields.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.value = '';
            el.dispatchEvent(new Event('input'));
        }
    });

    // Clear the marketplace-specific seller country dropdown
    clearDropdownSelection('sellerCountry');

    // Clear audio and subtitle language chips.
    // This is important when switching between platforms — Sports uses multi-select chips,
    // Social uses single-select. Without this, old chips would carry over to the next scan.
    clearDropdownSelection('audioLanguage');
    clearDropdownSelection('subtitleLanguage');

    const textFields = ['ddlInput1', 'ddlInput2', 'ddlInput3', 'noteInput', 'seasonInput', 'episodeInput'];
    textFields.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });

    // Re-load keyword default value if set by the user
    if (onSetupKeywordDefault) {
        onSetupKeywordDefault();
    }
}

