/**
 * DOM Module
 *
 * Centralizes all DOM interaction for the extension popup:
 *  - Cached element references (elements object)
 *  - Low-level show/hide helpers
 *  - High-level UI state functions (displayUi, reorderDropdowns, etc.)
 *  - Counter and button state helpers
 *
 * Import from here instead of querying the DOM directly in popup.js.
 */

// Import platform helpers and constants needed by displayUi / toggleMediaScanButton
import {
    PLATFORMS,
    ELEMENT_IDS,
    isSocialPlatform
} from '../config.js';

/**
 * Cached DOM Elements Object
 * Holds references to frequently accessed UI elements so we don't query the DOM repeatedly.
 */
export const elements = {
    getUrlsBtn: document.getElementById("getUrlsBtn"),
    infringingUrlContainer: document.getElementById("infringingUrlContainer"),
    currentInfringingUrlInput: document.getElementById("currentInfringingUrlInput"),
    sourceUrlContainer: document.getElementById("sourceUrlContainer"),
    currentSourceUrlInput: document.getElementById("currentSourceUrlInput"),
    editSourceUrlBtn: document.getElementById("editSourceUrlBtn"),
    m3u8UrlContainer: document.getElementById("m3u8UrlContainer"),
    currentM3u8UrlInput: document.getElementById("currentM3u8UrlInput"),
    editM3u8UrlBtn: document.getElementById("editM3u8UrlBtn"),
    sendToMediaScan: document.getElementById("sendToMediaScan"),
    websiteLanguage: document.getElementById("websiteLanguage"),
    clearCurrentUrlBtn: document.getElementById("clearCurrentUrlBtn"),
    screenshotSection: document.getElementById("screenshotSection"),
    youtubeSection: document.getElementById("youtube-section"),
    youtubeUrlList: document.getElementById("youtube-url-list"),
    toggle: document.getElementById("uploadToggle"),
    toggleLabel: document.getElementById("toggle-label"),
    liveVodToggle: document.getElementById("liveVodToggle"),
    liveVodLabel: document.getElementById("liveVodLabel"),
    liveVodContainer: document.getElementById("liveVodContainer"),
    recordBtn: document.getElementById("recordBtn"),
    recordStreamBtn: document.getElementById("recordStreamBtn"),
    streamDurationInput: document.getElementById("streamDurationInput"),
    recordStreamContainer: document.getElementById("recordStreamContainer"),
};

/**
 * Hide UI elements by their IDs
 */
export const hideElements = ids => ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
});

/**
 * Show UI elements by their IDs
 */
export const showElements = ids => ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = "block";
});

/**
 * Hide parent elements of inputs by their IDs
 */
export const hideParentElements = ids => ids.forEach(id => {
    const el = document.getElementById(id);
    if (el?.parentElement) el.parentElement.style.display = "none";
});

/**
 * Show parent elements of inputs by their IDs
 */
export const showParentElements = ids => ids.forEach(id => {
    const el = document.getElementById(id);
    if (el?.parentElement) el.parentElement.style.display = "block";
});

/**
 * Toggle dropdown group visibility and required status
 */
export const toggleGroupDisplay = (selector, visible, required = null) => {
    const group = document.querySelector(selector);
    if (!group) return;

    const wrapper = group.closest(".input-group");
    if (wrapper) wrapper.style.display = visible ? "block" : "none";

    const input = group.querySelector("input");
    const asterisk = group.querySelector("label span");

    if (required !== null && input) {
        if (selector.includes('tvChannels')) {
            console.log(`📺 toggling TV Channels: required=${required}, visible=${visible}`);
        }
        required ? input.setAttribute("required", "true") : input.removeAttribute("required");
        if (asterisk) asterisk.style.display = required ? "inline" : "none";
    }
};


// ============================================================
// HIGH-LEVEL UI STATE FUNCTIONS
// These control which sections are visible and how the popup
// layout looks depending on the current platform and state.
// ============================================================

/**
 * Dynamically adjust textarea rows based on non-empty line count.
 *
 * Ensures the textarea grows/shrinks to fit its content without overflow.
 *
 * @param {HTMLTextAreaElement} textarea - The textarea element to adjust
 * @param {number} minRows - Minimum number of visible rows (default: 1)
 * @param {number} maxRows - Maximum number of visible rows (default: 3)
 */
export function adjustTextareaRows(textarea, minRows = 1, maxRows = 3) {
    if (!textarea) return;
    // Count non-empty lines to determine required row count
    const nonEmptyLines = (textarea.value || '').split("\n").filter(l => l.trim().length > 0).length;
    // Clamp between min and max
    const rows = Math.min(maxRows, Math.max(minRows, nonEmptyLines || 1));
    textarea.rows = rows;
}


/**
 * Reorder dropdowns: Mandatory ones go into the main grid, optional ones
 * go into the non-mandatory section below.
 *
 * Called at the end of displayUi() to keep the layout consistent every time
 * the platform or toggle state changes.
 */
export function reorderDropdowns() {
    const mainGrid = document.getElementById('dropdown-grid');
    const nonMandatoryGrid = document.getElementById('non-mandatory-grid');
    const nonMandatorySection = document.getElementById('non-mandatory-section');

    // Safety check: all three containers must exist
    if (!mainGrid || !nonMandatoryGrid || !nonMandatorySection) {
        console.warn('⚠️ reorderDropdowns: one or more grid containers not found in DOM');
        return;
    }

    // Iterate over every dropdown on the page and move it to the right grid
    const dropdownContainers = document.querySelectorAll('.dropdown-container');
    dropdownContainers.forEach(container => {
        // We move the parent .input-group to keep label + input together
        const inputGroup = container.closest('.input-group');
        if (!inputGroup) return;

        // A dropdown is mandatory if its <input> has the `required` attribute
        const input = container.querySelector('input');
        const isRequired = input && input.hasAttribute('required');

        if (isRequired) {
            // Avoid unnecessary DOM moves if already in the right place
            if (inputGroup.parentElement !== mainGrid) {
                mainGrid.appendChild(inputGroup);
            }
        } else {
            if (inputGroup.parentElement !== nonMandatoryGrid) {
                nonMandatoryGrid.appendChild(inputGroup);
            }
        }
    });

    // Hide the entire non-mandatory section if there are no visible children
    let visibleCount = 0;
    Array.from(nonMandatoryGrid.children).forEach(child => {
        if (child.style.display !== 'none') visibleCount++;
    });
    nonMandatorySection.style.display = visibleCount > 0 ? 'block' : 'none';
}


/**
 * Display the correct UI layout for the given platform.
 *
 * This is the single source of truth for what the popup looks like when
 * the user's active tab matches a known platform. It:
 *  - Shows/hides the relevant sections (social vs sports views)
 *  - Configures which dropdowns are mandatory / visible
 *  - Updates labels and button text to match the context
 *  - Triggers reorderDropdowns() at the end to keep layout tidy
 *
 * @param {string} platform - One of the PLATFORMS constants (e.g. "youtube", "vod", "live")
 * @param {string} currentUrl  - The URL of the current active tab (used to pre-fill the URL input)
 */
export function displayUi(platform, currentUrl = "") {
    console.log(`🎨 displayUi called for platform: ${platform}, isSocial: ${isSocialPlatform(platform)}`);

    if (isSocialPlatform(platform)) {
        // ----------------------------------------------------------------
        // SOCIAL MEDIA VIEW (YouTube / Facebook / Instagram / Twitter)
        // Show the social URL list and hide sports-specific sections.
        // ----------------------------------------------------------------

        if (elements.liveVodContainer) elements.liveVodContainer.style.display = "none";

        // Hide sports-only sections
        hideElements(["screenshotSection", "sourceUrlContainer", "m3u8UrlContainer", "getUrlsBtn", "clearCurrentUrlBtn", "recordBtn"]);
        hideParentElements(["noteInput", "battingAppInput", "ddlInput1", "ddlInput2", "ddlInput3"]);

        // Show social-specific sections
        showElements(["part1", "part2", "youtube-section", "infringingUrlContainer"]);

        // Most social platforms hide website language and search engine
        toggleGroupDisplay('[data-dropdown="websiteLanguage"]', false);
        toggleGroupDisplay('[data-dropdown="searchEngine"]', false);
        // TV Channels is non-mandatory by default for social platforms
        toggleGroupDisplay('[data-dropdown="tvChannels"]', true, false);
        // Quality of print is shown but non-mandatory for most social platforms
        toggleGroupDisplay('[data-dropdown="qualityOfPrint"]', true, false);

        // Platform-specific overrides
        if (platform === PLATFORMS.FACEBOOK) {
            // Facebook uses subtitle language and mandatory quality of print
            toggleGroupDisplay('[data-dropdown="subtitleLanguage"]', true);
            toggleGroupDisplay('[data-dropdown="qualityOfPrint"]', true, true);
        } else if (platform === PLATFORMS.INSTAGRAM) {
            // Instagram uses subtitle language but hides TV Channels
            toggleGroupDisplay('[data-dropdown="subtitleLanguage"]', true);
            toggleGroupDisplay('[data-dropdown="tvChannels"]', false);
        } else if (platform === PLATFORMS.YOUTUBE) {
            // YouTube: quality of print is non-mandatory, no subtitle language
            toggleGroupDisplay('[data-dropdown="qualityOfPrint"]', true, false);
            toggleGroupDisplay('[data-dropdown="subtitleLanguage"]', false);
        }

        // Pre-fill the infringing URL input with the current tab URL
        if (elements.currentInfringingUrlInput) {
            elements.currentInfringingUrlInput.value = currentUrl || "Not Found";
        }

        // Set the submit button label for batch social submission
        const submitBtn = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
        if (submitBtn) submitBtn.textContent = "Send all to Mediascan";

        // Change the label to reflect social terminology
        const srcLabel = document.querySelector('label[for="currentInfringingUrlInput"]');
        if (srcLabel) {
            srcLabel.innerHTML = 'Source URL<span style="color: red;">*</span>';
        }

    } else {
        // ----------------------------------------------------------------
        // SPORTS / VOD / LIVE VIEW
        // Show the URL scanning and screenshot workflow.
        // ----------------------------------------------------------------

        // Show the Live/VOD toggle so users can switch between modes
        if (elements.liveVodContainer) elements.liveVodContainer.style.display = "flex";

        // Show the Get URLs button (hidden in social view)
        showElements(["getUrlsBtn"]);

        // Update URL input label to sports terminology
        const srcLabel = document.querySelector('label[for="currentInfringingUrlInput"]');
        if (srcLabel) {
            srcLabel.innerHTML = 'Linking URL<span style="color: red;">*</span>';
        }

        // Hide URL result sections initially — they appear after "Get URLs" is clicked
        hideElements(["sourceUrlContainer", "m3u8UrlContainer", "infringingUrlContainer"]);

        // Hide social-specific section
        hideElements(["youtube-section"]);

        // Show sports-only text input parent containers (note, app, DDL fields)
        showParentElements(["noteInput", "battingAppInput", "ddlInput1", "ddlInput2", "ddlInput3"]);

        // Sports platforms show all dropdowns; TV Channels is mandatory only for LIVE
        toggleGroupDisplay('[data-dropdown="qualityOfPrint"]', true, false);
        toggleGroupDisplay('[data-dropdown="websiteLanguage"]', true, false);
        toggleGroupDisplay('[data-dropdown="searchEngine"]', true, true);
        toggleGroupDisplay('[data-dropdown="subtitleLanguage"]', false, false);
        toggleGroupDisplay('[data-dropdown="tvChannels"]', true, platform === PLATFORMS.LIVE ? true : false);

        if (platform === PLATFORMS.LIVE) {
            const btn = document.getElementById("recordBtn");
            if (btn) btn.style.display = "flex";
        } else {
            hideElements(["recordBtn"]);
        }

        // Show the main layout sections
        showElements([ELEMENT_IDS.PART1, ELEMENT_IDS.PART2, "screenshotSection"]);

        // Set submit button to single-capture mode for sports
        const submitBtn = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
        if (submitBtn) {
            submitBtn.style.display = "block";
            submitBtn.textContent = "Send to Mediascan";
        }

        console.log(`✅ VOD/LIVE UI displayed for platform: ${platform}`);
    }

    // Always re-sort dropdowns after any UI change so mandatory ones stay on top
    reorderDropdowns();
}


/**
 * Show or hide the "Send to Mediascan" button based on URL check progress.
 *
 * The button only appears once ALL URLs in the job list have been verified,
 * preventing accidental partial submissions.
 *
 * @param {number} total   - Total number of URLs in the job list
 * @param {number} checked - Number of URLs that have been checked/verified
 */
export function toggleMediaScanButton(total, checked) {
    const submitButton = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
    if (!submitButton) {
        console.warn('⚠️ toggleMediaScanButton: submit button not found in DOM');
        return;
    }

    if (total > 0 && total === checked) {
        // All URLs verified — show the submit button
        submitButton.style.display = 'block';
    } else {
        // Still pending checks — keep button hidden
        submitButton.style.display = 'none';
    }

    // Always reset the button text when it comes back into view
    submitButton.textContent = "Send to Mediascan";
}


/**
 * Render the URL counter box above the job list.
 *
 * Displays a summary row showing Total / Checked / Pending / Failed counts.
 * If there are failed jobs, the Failed count becomes clickable — clicking it
 * exports those jobs to CSV and then removes them from the database.
 *
 * @param {number}   total    - Total number of URLs across all statuses
 * @param {number}   pending  - URLs not yet submitted
 * @param {number}   checked  - URLs that were successfully submitted
 * @param {number}   failed   - URLs that failed
 * @param {Object}   callbacks - Injected dependencies (kept separate to avoid circular imports):
 *   @param {Array}    callbacks.allJobs            - Full job array (used to filter failed jobs)
 *   @param {Function} callbacks.exportFailedJobsToCSV - Triggers CSV download of failed jobs
 *   @param {Function} callbacks.deleteJob           - Deletes a single job from storage
 *   @param {Function} callbacks.getCurrentPlatform  - Returns the active platform string
 *   @param {Function} callbacks.showError           - Shows an error message in the UI
 */
export function updateUrlCounts(total, pending, checked, failed, callbacks = {}) {
    // Create the counter box if it doesn't already exist
    let counterBox = document.getElementById("urlCountBox");
    if (!counterBox) {
        counterBox = document.createElement("div");
        counterBox.id = "urlCountBox";
        counterBox.style.cssText = `
            margin-bottom: 6px;
            font-size: 13px;
            font-weight: 650;
            color: #333;
        `;
        // Insert the counter box above the URL list
        if (elements.youtubeUrlList?.parentNode) {
            elements.youtubeUrlList.parentNode.insertBefore(counterBox, elements.youtubeUrlList);
        } else {
            console.warn('⚠️ updateUrlCounts: youtubeUrlList not found, counter box may not display correctly');
        }
    }

    // Render the counts — Failed count is a clickable link when > 0
    counterBox.innerHTML = `
        Total: ${total} |
        Checked: <span style="color:#28a745;">${checked}</span> |
        Pending: <span style="color:#ffc107;">${pending}</span> |
        Failed: ${failed > 0
            ? `<span id="failedCount" style="color:#c30010; cursor:pointer; text-decoration:underline;">${failed}</span>`
            : `<span style="color:#c30010;">${failed}</span>`
        }
    `;

    // Attach click handler to the Failed count to export + clear failed jobs
    if (failed > 0) {
        const failedEl = document.getElementById("failedCount");
        if (failedEl) {
            failedEl.addEventListener("click", async () => {
                try {
                    const { allJobs = [], exportFailedJobsToCSV, deleteJob, getCurrentPlatform, showError, showSuccess } = callbacks;
                    const platform = getCurrentPlatform?.() || 'vod';
                    const failedJobs = allJobs.filter(job => job.status === "failed");

                    if (!failedJobs.length) {
                        showError?.("No failed URLs found.", 2000);
                        return;
                    }

                    // Export failed jobs to CSV for the user to review offline
                    exportFailedJobsToCSV?.(failedJobs, callbacks);

                    // Remove failed jobs from the DB to unblock the list
                    for (const job of failedJobs) {
                        console.log("🗑️ Removing failed job:", job.url);
                        await deleteJob?.(job.url, platform);
                    }

                    // Update the counter to show 0 failed
                    updateUrlCounts(total, pending, checked, 0, callbacks);
                } catch (err) {
                    console.error("❌ Error processing failed jobs:", err);
                    callbacks.showError?.("Couldn't load failed URLs.", 2000);
                }
            });
        }
    }
}

