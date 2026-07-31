// Toggle Module — manages the two toggle controls in the popup:
//   1. Upload-mode toggle (social): "Upload all" (batch) vs "Upload one" (single)
//   2. Live/VOD toggle (sports): switches active platform between 'live' and 'vod'
//
// Callbacks are passed in from popup.js to avoid circular imports.

import { ELEMENT_IDS } from '../config.js';
import { getCurrentPlatform, setCurrentPlatform, setToggled } from '../state.js';
import { elements } from './dom.js';
import { refreshAllDropdownStyles } from './dropdowns.js';


// Force the upload-mode toggle back to "Upload all" (batch) and reset the
// surrounding UI. Called on tab change so the toggle doesn't persist in
// Single mode across different URLs.
export function resetToggleToBatchMode(messages = {}) {
    const { uploadAll = 'Upload all', submitAll = 'Send all to Mediascan' } = messages;

    if (!elements.toggle) {
        console.warn('resetToggleToBatchMode: toggle element not found');
        return;
    }

    elements.toggle.checked = false;
    setToggled(false);

    if (elements.toggleLabel) elements.toggleLabel.textContent = uploadAll;
    if (elements.socialUrlList) elements.socialUrlList.style.display = 'block';
    if (elements.screenshotSection) elements.screenshotSection.style.display = 'none';

    // Show the screenshot-mode toggle (per-URL / same-profile) in batch mode.
    const screenshotModeSection = document.getElementById('screenshotModeSection');
    if (screenshotModeSection) screenshotModeSection.style.display = 'block';

    const validateAndSaveBtn = document.getElementById('validateAndSaveBtn');
    if (validateAndSaveBtn) validateAndSaveBtn.style.visibility = 'visible';

    const submitButton = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
    if (submitButton) submitButton.textContent = submitAll;
}


// Attach event listeners to the Social upload-mode toggle and the
// "Validate & Save" button. Must be called once per popup load when the
// active tab is a social platform.
//
// Receives callbacks from popup.js to avoid importing heavy logic (API calls,
// job storage) into this module. `messages` carries UI text constants.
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
        console.warn('setupToggle: required toggle elements not found in DOM');
        return;
    }
    if (!validateAndSaveBtn) {
        console.warn('setupToggle: validateAndSaveBtn not found in DOM');
        return;
    }

    // "Validate" — collect unchecked URLs, send to backend for Phase 1 validation.
    validateAndSaveBtn.onclick = async () => {
        const platform = getCurrentPlatform();

        const formData = getFormData?.(platform);
        const validation = await validateFormData?.(formData, platform);
        if (!validation?.isValid) {
            errorHandler?.handleValidation(validation, validateAndSaveBtn);
            return;
        }

        setButtonState?.(validateAndSaveBtn, { text: 'checking...', color: 'gray', loading: true });

        // Filter down to URLs the backend hasn't seen yet.
        const allurls = await getAllJobs?.(platform) || [];
        const sourceUrls = allurls.filter(job => !job.checked).map(job => job.url);
        console.log(sourceUrls);

        // Guard: don't send an empty list — the backend returns 400.
        if (sourceUrls.length === 0) {
            setButtonState?.(validateAndSaveBtn, { text: 'Done!', color: 'green', resetAfter: 2500 });
            showErrorMessage?.('All URLs have already been checked. Clear the list and paste new URLs to validate.');
            return;
        }

        const response = await validateURLs?.({ ...formData, urls: sourceUrls }, platform);
        if (!response?.success) {
            setButtonState?.(validateAndSaveBtn, { text: 'Failed!', color: 'red', resetAfter: 2500 });
            showErrorMessage?.(response?.message);
            return;
        }

        // Refresh the URL list so newly-checked URLs show their status.
        const updatedJobs = await getAllJobs?.(platform) || [];
        populateSocialUrlList?.(updatedJobs, platform);

        setButtonState?.(validateAndSaveBtn, { text: 'Done!', color: 'green', resetAfter: 2500 });
        showSuccess?.('All URLs checked successfully!');
    };

    // Upload-mode toggle — switches between "Upload all" (batch) and "Upload one" (single).
    toggle.onchange = async () => {
        const isSingle = toggle.checked;
        toggleLabel.textContent = isSingle ? uploadOne : uploadAll;

        // Single mode: hide URL list + screenshot-mode toggle, show screenshot section.
        // Batch mode: vice versa.
        socialUrlList.style.display = isSingle ? 'none' : 'block';
        screenshotSection.style.display = isSingle ? 'block' : 'none';
        if (screenshotModeSection) screenshotModeSection.style.display = isSingle ? 'none' : 'block';
        validateAndSaveBtn.style.visibility = isSingle ? 'hidden' : 'visible';

        if (isSingle) {
            setToggled(true);
            document.getElementById(ELEMENT_IDS.URL_CAPTURE_SECTION).style.display = 'block';
            const submitButton = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
            if (submitButton) {
                submitButton.textContent = submitSingle;
                submitButton.style.display = 'block';
            }
            await refreshScreenshot?.();
        } else {
            setToggled(false);
            const platform = getCurrentPlatform();
            displayUi?.(platform, activeUrl);
            const urls = await getAllJobs?.(platform) || [];
            populateSocialUrlList?.(urls, platform);
        }
    };
}


// Attach a change listener to the Live/VOD toggle. When flipped, updates the
// current platform in state, redraws the UI via displayUi(), and refreshes
// dropdown styles to reflect any required/optional changes.
// `displayUi` is passed in to avoid a circular import with dom.js.
export function setupLiveVodListener(displayUi, getCurrentUrl) {
    const { liveVodToggle, liveVodLabel } = elements;

    if (!liveVodToggle || !liveVodLabel) {
        console.warn('setupLiveVodListener: liveVodToggle or liveVodLabel not found');
        return;
    }

    liveVodToggle.addEventListener('change', () => {
        const url = getCurrentUrl?.() || '';
        if (liveVodToggle.checked) {
            liveVodLabel.textContent = 'LIVE';
            liveVodLabel.style.color = '#ff0000';
            setCurrentPlatform('live');
            displayUi?.('live', url);
        } else {
            liveVodLabel.textContent = 'VOD';
            liveVodLabel.style.color = '#ffffff';
            setCurrentPlatform('vod');
            displayUi?.('vod', url);
        }
        refreshAllDropdownStyles();
    });
}
