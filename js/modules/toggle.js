/**
 * Toggle Module — js/modules/toggle.js
 *
 * Manages the two independent toggle controls in the popup:
 *
 *  1. Upload-mode toggle (social platforms):
 *     - "Upload all" (Batch mode) vs "Upload one" (Single mode)
 *     - Switching to Single mode shows the screenshot section and submits one URL
 *     - setupToggle()         → attaches event listeners + Validate & Save button
 *     - resetToggleToBatchMode() → forces toggle back to Batch mode (e.g. on tab change)
 *
 *  2. Live/VOD toggle (sports platforms):
 *     - Switches the active platform between "live" and "vod"
 *     - setupLiveVodListener() → attaches change listener and updates UI/dropdowns
 *
 * Dependencies are either imported from sibling modules or passed via parameters
 * to keep this module loosely coupled from popup.js.
 */

// ---- Config / state helpers ----
import { ELEMENT_IDS } from '../config.js';
import { getCurrentPlatform, setCurrentPlatform, setToggled } from '../state.js';

// ---- DOM elements object ----
import { elements } from './dom.js';

// ---- Dropdown style refresh ----
import { refreshAllDropdownStyles } from './dropdowns.js';


// ============================================================
// RESET TOGGLE TO BATCH MODE
// ============================================================

/**
 * Reset the upload-mode toggle to "Batch" (OFF) and update the surrounding UI.
 *
 * Called whenever the user switches to a new browser tab so that the toggle
 * doesn't persist in "Single" mode across different URLs.
 *
 * This function reads the text constants it needs from a `messages` parameter
 * to stay decoupled from popup.js's UI_MESSAGES object.
 *
 * @param {Object} messages - Text strings for button/label updates:
 *   @param {string} messages.uploadAll    - Label text for "Upload all" (batch) mode
 *   @param {string} messages.submitAll    - Submit-button text for batch mode
 */
export function resetToggleToBatchMode(messages = {}) {
    const { uploadAll = 'Upload all', submitAll = 'Send all to Mediascan' } = messages;

    if (!elements.toggle) {
        console.warn('⚠️ resetToggleToBatchMode: toggle element not found');
        return;
    }

    // Force toggle to OFF position (batch mode)
    elements.toggle.checked = false;
    setToggled(false);

    // Update the toggle label text
    if (elements.toggleLabel) {
        elements.toggleLabel.textContent = uploadAll;
    }

    // Show the URL list — it's hidden in Single mode
    if (elements.socialUrlList) {
        elements.socialUrlList.style.display = 'block';
    }

    // Hide the screenshot section — it's only shown in Single mode
    if (elements.screenshotSection) {
        elements.screenshotSection.style.display = 'none';
    }

    // Show the screenshot-mode toggle (per-URL / same-profile) in batch mode
    const screenshotModeSection = document.getElementById('screenshotModeSection');
    if (screenshotModeSection) {
        screenshotModeSection.style.display = 'block';
    }

    // Keep the Validate & Save button visible in batch mode
    const validateAndSaveBtn = document.getElementById('validateAndSaveBtn');
    if (validateAndSaveBtn) {
        validateAndSaveBtn.style.visibility = 'visible';
    }

    // Reset the submit button text to batch wording
    const submitButton = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
    if (submitButton) {
        submitButton.textContent = submitAll;
    }

    console.log('🔄 Toggle reset to Batch mode');
}


// ============================================================
// SETUP SOCIAL UPLOAD TOGGLE
// ============================================================

/**
 * Attach event listeners to the Social upload-mode toggle and the
 * "Validate & Save" (status check) button.
 *
 * Must be called once per page load (after login) when the active tab
 * is a social media platform (YouTube / Instagram / Facebook).
 *
 * The function intentionally receives several callbacks from popup.js to
 * avoid importing heavy logic (API calls, job storage) into this module.
 *
 * @param {string} activeUrl - The URL of the currently active browser tab.
 *                             Used to restore the batch UI if the user toggles back.
 * @param {Object} callbacks - Functions that live in popup.js / other modules:
 *   @param {Function} callbacks.getFormData           - Assembles the form payload
 *   @param {Function} callbacks.validateFormData      - Validates the payload
 *   @param {Function} callbacks.errorHandler          - { handleValidation } — shows validation errors
 *   @param {Function} callbacks.setButtonState        - Updates button text/color/loading state
 *   @param {Function} callbacks.getAllJobs            - Reads all stored jobs for a platform
 *   @param {Function} callbacks.validateURLs           - Validates URLs against the server
 *   @param {Function} callbacks.populateSocialUrlList - Re-renders the URL list
 *   @param {Function} callbacks.displayUi             - Resets the layout for a platform
 *   @param {Function} callbacks.refreshScreenshot     - Captures a fresh screenshot
 *   @param {Function} callbacks.showError             - Shows an error toast
 *   @param {Function} callbacks.showSuccess           - Shows a success toast
 *   @param {Function} callbacks.showErrorMessage      - Alias for showError used in validateAndSave
 * @param {Object} messages - UI text constants:
 *   @param {string} messages.uploadOne   - Label for Single mode
 *   @param {string} messages.uploadAll   - Label for Batch mode
 *   @param {string} messages.submitSingle - Submit button text in Single mode
 */
export async function setupToggle(activeUrl, callbacks = {}, messages = {}) {
    const {
        getFormData,
        validateFormData,
        errorHandler,
        setButtonState,
        getAllJobs,
        validateURLs,
        populateSocialUrlList,
        displayUi,
        refreshScreenshot,
        showError,
        showSuccess,
        showErrorMessage
    } = callbacks;

    const {
        uploadOne = 'Upload one',
        uploadAll = 'Upload all',
        submitSingle = 'Submit Single'
    } = messages;

    const { toggle, toggleLabel, socialUrlList, screenshotSection } = elements;
    const screenshotModeSection = document.getElementById('screenshotModeSection');
    const validateAndSaveBtn = document.getElementById('validateAndSaveBtn');

    if (!toggle || !toggleLabel || !socialUrlList || !screenshotSection) {
        console.warn('⚠️ setupToggle: required toggle elements not found in DOM');
        return;
    }

    if (!validateAndSaveBtn) {
        console.warn('⚠️ setupToggle: validateAndSaveBtn not found in DOM');
        return;
    }

    // ------------------------------------------------------------------
    // "Validate & Save" button — checks whether URLs are already in DB
    // and saves any new ones before the user presses "Send to Mediascan".
    // ------------------------------------------------------------------
    validateAndSaveBtn.onclick = async () => {
        const platform = getCurrentPlatform();

        // Step 1: Collect form values and validate mandatory fields
        const formData = getFormData?.(platform);
        const validation = await validateFormData?.(formData, platform);
        console.log('validation:', validation, 'formData:', formData);

        if (!validation?.isValid) {
            // Show which fields failed validation
            errorHandler?.handleValidation(validation, validateAndSaveBtn);
            return;
        }

        // Step 2: Set button to "checking…" loading state
        setButtonState?.(validateAndSaveBtn, { text: 'checking...', color: 'gray', loading: true });

        // Step 3: Fetch all stored jobs and filter down to unchecked URLs
        const allurls = await getAllJobs?.(platform) || [];
        console.log('All stored jobs:', allurls);

        const sourceUrls = allurls
            .filter(job => !job.checked)  // Only send ones not yet verified
            .map(job => job.url);

        // Guard: if every URL has already been checked, don't send an empty
        // list to the server (it returns 400 "URL List is empty").
        // This can happen when the user re-pastes URLs they already submitted
        // in a previous session — the jobs exist but are all checked:true.
        if (sourceUrls.length === 0) {
            console.log('ℹ️ No unchecked URLs to submit — all jobs already checked.');
            setButtonState?.(validateAndSaveBtn, { text: 'Done!', color: 'green', resetAfter: 2500 });
            showErrorMessage?.('All URLs have already been checked. Clear the list and paste new URLs to validate.');
            return;
        }

        const payload = { ...formData, urls: sourceUrls };
        console.log('Payload to server:', payload);

        // Step 4: Send unchecked URLs to server
        const response = await validateURLs?.(payload, platform);
        console.log('Server response:', response);

        if (!response?.success) {
            console.error('❌ Upload failed:', response?.message);
            setButtonState?.(validateAndSaveBtn, { text: 'Failed!', color: 'red', resetAfter: 2500 });
            showErrorMessage?.(response?.message);
            return;
        }

        // Step 5: Refresh the URL list to show updated statuses
        const updatedJobs = await getAllJobs?.(platform) || [];
        console.log('Updated jobs:', updatedJobs);
        populateSocialUrlList?.(updatedJobs, platform);

        console.log('✅ Upload success:', response?.data);
        setButtonState?.(validateAndSaveBtn, { text: 'Done!', color: 'green', resetAfter: 2500 });
        showSuccess?.('All URLs checked successfully!');
    };

    // ------------------------------------------------------------------
    // Upload-mode toggle — switches between "Upload all" and "Upload one"
    // ------------------------------------------------------------------
    toggle.onchange = async () => {
        const isSingle = toggle.checked;

        // Update label to reflect current mode
        toggleLabel.textContent = isSingle ? uploadOne : uploadAll;

        // Show/hide sections based on mode:
        // - Single mode: screenshot section for one-URL capture
        // - Batch  mode: URL list for bulk submission
        socialUrlList.style.display = isSingle ? 'none' : 'block';
        screenshotSection.style.display = isSingle ? 'block' : 'none';
        if (screenshotModeSection) screenshotModeSection.style.display = isSingle ? 'none' : 'block';

        // Hide the Validate & Save button in Single mode (not needed there)
        validateAndSaveBtn.style.visibility = isSingle ? 'hidden' : 'visible';

        if (isSingle) {
            // ---- Enter Single mode ----
            setToggled(true);
            document.getElementById(ELEMENT_IDS.URL_CAPTURE_SECTION).style.display = 'block';

            // Show submit button with single-URL text
            const submitButton = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
            if (submitButton) {
                submitButton.textContent = submitSingle;
                submitButton.style.display = 'block';
            }

            // Capture a fresh screenshot immediately
            await refreshScreenshot?.();

        } else {
            // ---- Return to Batch mode ----
            setToggled(false);
            const platform = getCurrentPlatform();

            // Restore the batch UI layout for this platform
            displayUi?.(platform, activeUrl);

            // Reload the URL list from storage
            const urls = await getAllJobs?.(platform) || [];
            console.log(`Batch URLs for ${platform}:`, urls);
            populateSocialUrlList?.(urls, platform);
        }
    };
}


// ============================================================
// LIVE / VOD TOGGLE LISTENER
// ============================================================

/**
 * Attach a change listener to the Live/VOD toggle.
 *
 * When flipped, this updates the current platform in state and redraws the
 * full UI layout via displayUi(), then refreshes all dropdown styling to
 * reflect any required/optional changes (e.g. TV Channel becomes mandatory
 * in LIVE mode).
 *
 * @param {Function} displayUi - The UI layout function from dom.js (passed in
 *                               to avoid a circular import between toggle.js and dom.js)
 * @param {Function} [getCurrentUrl] - Returns the popup's current tab URL so the
 *                                     toggle doesn't pass an empty string to displayUi.
 */
export function setupLiveVodListener(displayUi, getCurrentUrl) {
    const { liveVodToggle, liveVodLabel } = elements;

    if (!liveVodToggle || !liveVodLabel) {
        console.warn('⚠️ setupLiveVodListener: liveVodToggle or liveVodLabel not found in DOM');
        return;
    }

    liveVodToggle.addEventListener('change', () => {
        // Read the current tab URL once — passed to displayUi so the Linking URL
        // field stays populated instead of being overwritten with "Not Found".
        const url = getCurrentUrl?.() || '';
        if (liveVodToggle.checked) {
            // ---- LIVE mode ----
            liveVodLabel.textContent = 'LIVE';
            liveVodLabel.style.color = '#ff0000'; // Red text to emphasise live state

            setCurrentPlatform('live');
            displayUi?.('live', url); // Redraws UI with LIVE-specific mandatory fields
        } else {
            // ---- VOD mode ----
            liveVodLabel.textContent = 'VOD';
            liveVodLabel.style.color = '#ffffff';

            setCurrentPlatform('vod');
            displayUi?.('vod', url);
        }

        // Re-apply dropdown border colours (required=red, optional=blue)
        // after platform change which may alter which dropdowns are mandatory
        refreshAllDropdownStyles();
    });

    console.log('✅ Live/VOD listener attached');
}
