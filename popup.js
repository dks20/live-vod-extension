/**
 * Sports Extension - Main Popup Logic
 * 
 * This extension helps users submit discovery data to Mediascan:
 * 1. Checks login status and loads dropdown data
 * 2. Scans webpage for iframe URLs and M3U8 streams
 * 3. Captures screenshots with overlay text
 * 4. Validates and submits form data
 * 
 * Main entry point for the extension popup interface
 */

// ============ ES6 MODULE IMPORTS ============
import { checkLoginStatus, fetchDropdownData, submitDiscoveryData, validateURLs } from './api.js';
import { ELEMENT_IDS, PLATFORMS, userId, UI_MESSAGES, ERROR_MESSAGES, MAX_VIDEO_DURATION } from './js/config.js';
import {
  displayErrorMessage as showError,
  displaySuccessMessage as showSuccess,
  displayLoadingErrorMessage as showErrorMessage,
  setButtonState,
  hideLoadingMessage,
  hideErrorContainer,
  addTextOverlay
} from './js/utils/ui.js';
import {
  getCachedLoginData,
  cacheLoginData,
  addJob, getAllJobs
} from './js/utils/storage.js';
import { validateFormData, setupWordCounterForInput as setupWordCounter, isValidUrlOrDomain } from './js/utils/validation.js';
import {
  loadDropdownData,
  initializeAllDropdowns,
  initializeDefaultValues,
  getSelectedValue,
  autoSelectWebsiteLanguage,
  refreshAllDropdownStyles,
  clearLanguageSelections,
  clearAllLanguageChips
} from './js/modules/dropdowns.js';
import { getSystemTimeUTC, captureScreenshotWithRetry, refreshScreenshot, clearScreenshot, handleRecordStream, checkRecordingState, clearRecordingInfo } from './js/modules/capture.js';

// Import state helpers from config
import {
  setUserId, getUserId,
  getCurrentPlatform, setCurrentPlatform,
  isSocialPlatform, isSportsPlatform,
  isToggled, setToggled,
  getScreenshot, setCapturedScreenshot,
  getCapturedVideo, setCapturedVideo,
  indentifyCurrentPage
} from './js/config.js';
import {
  elements,
  hideElements, showElements,
  toggleGroupDisplay,
  displayUi,
  toggleMediaScanButton,
  updateUrlCounts,
  adjustTextareaRows,
  populateSimpleUrlList,
  initializeDDLDomainExtraction
} from './js/modules/dom.js';

// Phase 3 — toggle and form logic moved to dedicated modules
import { resetToggleToBatchMode, setupToggle, setupLiveVodListener } from './js/modules/toggle.js';
import { getFormData, setupKeywordDefault, updateKeywordButtonVisibility } from './js/modules/form.js';
// ============ COMPATIBILITY LAYER ============


// Simple Error Handler implementation
const errorHandler = {
  handleValidation: (validation, btn) => {
    console.error("Validation Error:", validation);
    if (validation.missingFields && validation.missingFields.length > 0) {
      showError(`Missing field: ${validation.missingFields[0]}`);
    } else if (validation.invalidFields && validation.invalidFields.length > 0) {
      showError(validation.invalidFields[0].message);
    } else {
      showError("Validation failed.");
    }
    if (btn) setButtonState(btn, { text: "Invalid", color: "red", resetAfter: 2000 });
  },
  handleAuth: (msg) => {
    console.error("Auth Error:", msg);
    showError(msg);
  },
  handleNetwork: (error, context) => {
    console.error(`Network Error inside ${context}:`, error);
    showError("Network error occurred.");
  }
};// ------------------------------------------------------------
// Shared toggle-callbacks factory — used by both checkLogin and
// loadSocialJobsAndToggle so they always pass the same dependencies.
// ------------------------------------------------------------
const buildToggleCallbacks = () => ({
  getFormData: (platform) => getFormData(platform, { userId: getUserId(), getSelectedSourceUrl }),
  validateFormData,
  errorHandler,
  setButtonState,
  getAllJobs,
  validateURLs,
  populateSimpleUrlList,
  displayUi,
  refreshScreenshot,
  showError,
  showSuccess,
  showErrorMessage: showError
});/**
 * Helper to determine tab transition type
 */
function determineTransitionType(detectedIsSocial, currentIsSocial, detectedPlatform, currentPlatform) {
  if (detectedIsSocial !== currentIsSocial) return 'SOCIAL_SPORTS_TYPE_SWITCH';
  if (detectedIsSocial && detectedPlatform !== currentPlatform) return 'SOCIAL_PLATFORM_SWITCH';
  if (!detectedIsSocial) return 'SPORTS_TAB_SWITCH';
  return 'SOCIAL_URL_REFRESH';
}

/**
 * Applies common UI reset when we switch to a different platform.
 */
function switchPlatformContext(platform, url) {
  setCurrentPlatform(platform, 'handleTabChange:switchContext');
  clearScreenshot();
  clearAllLanguageChips();
  displayUi(platform, url);
}

/**
 * Loads social jobs list and reconnects toggle actions for current page.
 */
async function loadSocialJobsAndToggle(url, platform, shouldResetToggle = false) {
  const urls = await getAllJobs(platform);
  console.log(`Loading ${urls.length} URLs for ${platform}`);
  populateSimpleUrlList(urls, platform);

  if (shouldResetToggle) {
    resetToggleToBatchMode({
      uploadAll: UI_MESSAGES.UPLOAD_ALL,
      submitAll: UI_MESSAGES.SUBMIT_ALL
    });
  }

  // Rebind toggle callbacks so validate-and-save keeps working after tab switch.
  await setupToggle(url, buildToggleCallbacks(), UI_MESSAGES);
}

/**
 * Resets SPORTS page sections for a new tab URL.
 */
function resetSportsViewForNewTab(url) {
  if (elements.currentInfringingUrlInput) {
    elements.currentInfringingUrlInput.value = url;
  }

  showElements(["getUrlsBtn"]);

  const srcLabel = document.querySelector('label[for="currentInfringingUrlInput"]');
  if (srcLabel) {
    srcLabel.innerHTML = 'Linking URL<span style="color: red;">*</span>';
  }

  elements.currentSourceUrlInput.value = "";
  elements.currentM3u8UrlInput.value = "";

  hideElements(["sourceUrlContainer", "m3u8UrlContainer", "infringingUrlContainer"]);
  console.log('URL sections hidden, Get URLs button shown');
}

/**
 * Shared refresh used for social pages when only URL/list state changed.
 */
async function refreshSocialListForPlatform(platform, resetToggle = true) {
  clearScreenshot();
  clearAllLanguageChips();

  if (resetToggle) {
    resetToggleToBatchMode({
      uploadAll: UI_MESSAGES.UPLOAD_ALL,
      submitAll: UI_MESSAGES.SUBMIT_ALL
    });
  }

  const urls = await getAllJobs(platform);
  populateSimpleUrlList(urls, platform);
}

/**
 * Executes one tab-transition path.
 */
async function applyTabTransition({ transitionType, detectedPlatform, currentPlatform, detectedIsSocial, url }) {
  switch (transitionType) {
    case 'SOCIAL_SPORTS_TYPE_SWITCH': {
      console.log(`Platform TYPE changed: ${currentPlatform} to ${detectedPlatform}`);
      switchPlatformContext(detectedPlatform, url);
      if (detectedIsSocial) {
        await loadSocialJobsAndToggle(url, detectedPlatform);
      } else {
        resetSportsViewForNewTab(url);
      }
      return;
    }

    case 'SOCIAL_PLATFORM_SWITCH': {
      console.log(`Social platform changed: ${currentPlatform} to ${detectedPlatform}`);
      switchPlatformContext(detectedPlatform, url);
      await loadSocialJobsAndToggle(url, detectedPlatform, true);
      return;
    }

    case 'SPORTS_TAB_SWITCH': {
      console.log('Sports platform tab changed');
      if (detectedPlatform !== currentPlatform) {
        setCurrentPlatform(detectedPlatform, 'handleTabChange:liveVodChange');
        toggleGroupDisplay('[data-dropdown="tvChannel"]', true, detectedPlatform === PLATFORMS.LIVE);
      }
      clearScreenshot();
      clearAllLanguageChips();
      resetSportsViewForNewTab(url);
      return;
    }

    case 'SOCIAL_URL_REFRESH': {
      console.log('Same platform, just updating URL');
      if (elements.currentInfringingUrlInput) {
        elements.currentInfringingUrlInput.value = url;
      }
      if (detectedIsSocial) {
        await refreshSocialListForPlatform(detectedPlatform, true);
      }
      return;
    }

    default:
      return;
  }
}

/**
 * Handle tab change notifications from background script
 */
async function handleTabChange(tabId, url) {
  console.log(`Side Panel: Tab changed to ${tabId} - ${url}`);

  try {
    const cached = await getCachedLoginData();
    if (!cached.isCacheValid) {
      console.log('Cache invalid, skipping tab change handling');
      return;
    }

    const userId = getUserId();
    if (!userId) {
      console.log('No user logged in, skipping tab change handling');
      return;
    }

    setUserId(cached.loginInfo.userId, 'handleTabChange:cached');

    let detectedPlatform = indentifyCurrentPage(url) || PLATFORMS.VOD;
    if (!isSocialPlatform(detectedPlatform) && elements.liveVodToggle?.checked) {
      detectedPlatform = PLATFORMS.LIVE;
    }
    const currentPlatform = getCurrentPlatform();
    const detectedIsSocial = isSocialPlatform(detectedPlatform);
    const currentIsSocial = isSocialPlatform(currentPlatform);

    const transitionType = determineTransitionType(detectedIsSocial, currentIsSocial, detectedPlatform, currentPlatform);
    console.log(`Tab transition: ${transitionType}`);

    await applyTabTransition({
      transitionType,
      detectedPlatform,
      currentPlatform,
      detectedIsSocial,
      url
    });

    await checkRecordingState();
    refreshAllDropdownStyles();
    console.log('Side panel UI refreshed for new tab');
  } catch (error) {
    console.error('Error refreshing side panel:', error);
    showError('Failed to refresh panel. Please try again.');
  }
}

/**
 * Listen for messages from background script
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'TAB_CHANGED') {
    handleTabChange(message.tabId, message.url);
    sendResponse({ received: true });
  }
  if (message.type === 'JOB_SAVED') {
    const platform = message.platform || getCurrentPlatform();
    getAllJobs(platform).then(urls => populateSimpleUrlList(urls, platform));
    sendResponse({ received: true });
  }
  if (message.type === 'VIDEO_PREVIEW_READY') {
    showVideoPreview(message.previewUrl);
    sendResponse({ received: true });
  }
  return true;
});
console.log('Side panel tab change listener registered');

function showVideoPreview(previewUrl) {
  const container = document.getElementById('videoPreviewContainer');
  const video = document.getElementById('previewVideo');
  const closeBtn = document.getElementById('closePreviewBtn');
  if (!container || !video || !closeBtn) return;

  video.src = previewUrl;
  container.style.display = 'block';
  closeBtn.onclick = () => {
    container.style.display = 'none';
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(previewUrl);
  };
}

// ============ LOGIN & AUTHENTICATION ============


/*** Check if user is logged in and load dropdown data */
async function checkLogin() {
  console.log("ðŸ” Checking login status...");

  // Check cached data first
  const cached = await getCachedLoginData();

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeUrl = activeTab?.url || '';

  // Detect platform from URL
  let detectedPlatform = indentifyCurrentPage(activeUrl) || PLATFORMS.VOD;

  if (cached.isCacheValid) {
    console.log("âœ… Using cached data");
    setUserId(cached.loginInfo.userId, 'checkLogin:cached');

    if (isSocialPlatform(detectedPlatform)) {
      setCurrentPlatform(detectedPlatform, 'checkLogin:detected');
      displayUi(detectedPlatform, activeUrl);
      const urls = await getAllJobs(detectedPlatform);
      console.log(`here are the ${detectedPlatform} urls`, urls);
      populateSimpleUrlList(urls, detectedPlatform);
      // Build shared callbacks object that toggle.js's setupToggle will use
      // (avoids importing heavy API logic into the toggle module)
      await setupToggle(activeUrl, buildToggleCallbacks(), UI_MESSAGES);
    }
    else {
      displayUi(detectedPlatform, activeUrl);

    }

    // Set current platform for dropdown logic
    setCurrentPlatform(getCurrentPlatform());

    // Initialize dropdowns
    initializeAllDropdowns();

    //Setup event listeners
    setupEventListeners();

    // Load cached dropdown data
    loadDropdownData(cached.dropdownData);
    return;
  }

  // Show loading indicator immediately
  showSuccess(UI_MESSAGES.CHECKING_LOGIN, 0); // 0 = don't auto-hide

  try {
    // Fetch fresh data with timeout
    console.log("ðŸ”„ Fetching fresh data...");
    const loginResult = await checkLoginStatus();
    console.log("loginResult---------------", loginResult);

    if (loginResult.success) {
      showSuccess("You Logged in successfully!", 5000);
      displayUi(detectedPlatform, activeUrl);
      console.log("âœ… Login successful");
      setUserId(loginResult.userId, 'checkLogin:fresh');

      // Fetch dropdown data
      const dropdownResult = await fetchDropdownData();

      if (dropdownResult.success) {
        console.log('âœ… Dropdown data loaded:', dropdownResult.data);
        // Cache the data
        await cacheLoginData(getUserId(), dropdownResult.data);
        // Initialize dropdowns
        initializeAllDropdowns();

        //Setup event listeners
        setupEventListeners();

        // Load Fresh dropdown data
        loadDropdownData(dropdownResult.data);
      } else {
        showError(`Failed to load dropdown data: ${dropdownResult.error}`);
      }
    } else {
      console.log("âŒ Not logged in");
      setUserId(null, 'checkLogin:notLoggedIn');
      hideLoadingMessage();
      errorHandler.handleAuth(ERROR_MESSAGES.NOT_LOGGED_IN);
    }
  } catch (error) {
    errorHandler.handleNetwork(error, 'checkLogin');
  }
}

// =========================== PASTE URLS FUNCTIONALITIES ============================

async function handlePasteInUrlBox(event) {
  event.preventDefault();

  const text = (event.clipboardData || window.clipboardData)?.getData("text")?.trim();
  if (!text) return;

  const platform = getCurrentPlatform()?.toLowerCase() || PLATFORMS.YOUTUBE;

  // ðŸ” Define platform regexes
  const regexMap = {
    youtube: /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/g,

    instagram: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:[^\/]+\/)?(?:p|reel)\/([A-Za-z0-9_-]+)/g,

    facebook: /(?:https?:\/\/)?(?:www\.)?facebook\.com\/(?:(?:[^\/?#]+\/)?(?:reel|videos)\/(\d+)|watch\/?\?(?:.*&)?v=(\d+))/g,

    twitter: /(?:https?:\/\/)?(?:www\.)?(?:twitter|x)\.com\/[^\/?#]+\/status\/(\d+)/g
  };

  const regex = regexMap[platform];
  if (!regex) {
    showError(`Unsupported platform: ${platform}`, 2500);
    return;
  }

  // Extract all valid URLs for the current platform
  const matches = [...text.matchAll(regex)];
  if (!matches.length) {
    showError(`No valid ${platform} URLs found in pasted text.`, 2500);
    return;
  }

  // âœ… Normalize and deduplicate based on platform
  let newUrls = [];
  switch (platform) {
    case "youtube":
      newUrls = [...new Set(
        matches.map(m => {
          const fullMatch = m[0]; // the original matched URL
          const videoId = m[1];   // the extracted video ID

          // If the original URL was a Shorts URL, keep it as Shorts
          if (fullMatch.includes('/shorts/')) {
            return `https://www.youtube.com/shorts/${videoId}/`;
          }

          // Otherwise (watch?v= or youtu.be) normalize to /watch?v=
          let base = `https://www.youtube.com/watch?v=${videoId}`;
          return base.endsWith("/") ? base : base + "/";
        })
      )];
      break;

    case "instagram":
      newUrls = [...new Set(matches.map(m => {
        const type = m[0].includes("/reel/") ? "reel" : "p";
        return `https://www.instagram.com/${type}/${m[1]}/`;
      }))];
      break;

    case "facebook":
      newUrls = [...new Set(matches.map(m => {
        const full = m[0]; // the entire matched URL
        // Normalize: ensure trailing slash
        return full.endsWith("/") ? full : full + "/";
      }))];
      break;

    case "twitter":
      newUrls = [...new Set(matches.map(m => `https://twitter.com/i/web/status/${m[1]}`))];
      break;

    default:
      showError(`Unsupported platform: ${platform}`, 2500);
      return;
  }

  try {
    const existingJobs = await getAllJobs(platform);
    const existingUrlSet = new Set(existingJobs.map(job => job.url));

    // Filter out already stored URLs
    const uniqueNewUrls = newUrls.filter(url => !existingUrlSet.has(url));

    if (uniqueNewUrls.length === 0) {
      showSuccess(`All pasted ${platform} URLs already exist.`, 2500);
      return;
    }

    // Save new URLs
    for (const url of uniqueNewUrls) {
      await addJob(url, platform);
    }

    // Refresh list
    const updatedJobs = await getAllJobs(platform);
    populateSimpleUrlList(updatedJobs, platform);

    // Smooth scroll
    elements.youtubeUrlList.scrollTo({
      top: elements.youtubeUrlList.scrollHeight,
      behavior: "smooth",
    });

    showSuccess(`âœ… Added ${uniqueNewUrls.length} new ${platform} URL(s).`, 3000);

  } catch (error) {
    console.error(`âŒ Error processing ${platform} URLs:`, error);
    showError(`Failed to process ${platform} URLs.`, 3000);
  }

  // Clear paste box
  event.target.innerText = "";
}



// ============ MEDIA COLLECTION ============

/**
 * Get URLs from current page
 */
async function getUrlsFromPage() {
  try {
    console.log("ðŸ” Getting URLs from page...");

    if (elements.infringingUrlContainer) elements.infringingUrlContainer.style.display = "block";
    if (elements.sourceUrlContainer) elements.sourceUrlContainer.style.display = "block";
    if (elements.m3u8UrlContainer) elements.m3u8UrlContainer.style.display = "block";
    //showing edit m3u8 url button
    if (elements.editM3u8UrlBtn) elements.editM3u8UrlBtn.style.display = "inline-block";

    //showing edit source url button
    if (elements.editSourceUrlBtn) elements.editSourceUrlBtn.style.display = "inline-block";

    // current values of the inputs
    let sourceUrlValue = elements.currentSourceUrlInput.value;
    let m3u8UrlValue = elements.currentM3u8UrlInput.value;


    // Show DDL domain extraction button
    document.getElementById("ddlDomainBtn").style.display = "inline-block";

    // Get current tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    elements.currentInfringingUrlInput.value = tab.url;
    console.log("Tab URL:", tab.url);

    // // Check for saved edited URLs first
    // const savedUrls = await loadEditedUrlsForCurrentTab();
    try {

      // 3ï¸âƒ£ Ask BACKGROUND SCRIPT for media info
      const data = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: "getCurrentStream", tabUrl: tab.url, tabId: tab.id }, (response) => {
          resolve(response || {});
        });
      });

      // Extract the actual media information from the response object
      console.log("ðŸ“¦ Received from background:", data);

      const iframe = data.iframeSrc || null;
      const m3u8 = data.m3u8 || null;
      const ts = data.ts || null;
      const flv = data.flv || null;
      const language = data.language || "Unknown";

      // showing website language
      if (language && language !== "Unknown") {
        autoSelectWebsiteLanguage(language);
      }

      if (m3u8 || ts) {
        console.log("âœ… Using HLS/iframe-based streaming");
        // Update form fields
        elements.currentSourceUrlInput.value = iframe ? iframe : "No iframe URLs found";
        adjustTextareaRows(elements.currentSourceUrlInput, 1, 3);

        elements.currentM3u8UrlInput.value = m3u8 || ts || "No HLS URLs found";
        // elements.currentM3u8UrlInput.value = data.lastAny || "No HLS URLs found";
        adjustTextareaRows(elements.currentM3u8UrlInput, 1, 3);

      } else if (flv) {
        console.log("âœ… Using FLV stream");
        elements.currentSourceUrlInput.value = flv;
        elements.currentM3u8UrlInput.value = "No HLS URLs found";
      } else {
        console.log("âŒ No media URLs found");
        elements.currentSourceUrlInput.value = "No iframe or stream URLs found";
        elements.currentM3u8UrlInput.value = "No HLS URLs found";
      }

      // Sync DDL Index 1 with updated URLs
      syncDDLIndex1WithSourceUrls();

      if (sourceUrlValue !== elements.currentSourceUrlInput.value
        || m3u8UrlValue !== elements.currentM3u8UrlInput.value) {
        // Capture screenshot
        await refreshScreenshot();
      }
    } catch (error) {
      console.error("âŒ Failed to restore saved URLs:", error);
    }

  } catch (error) {
    console.error("âŒ Error getting URLs:", error);
    elements.currentSourceUrlInput.value = "No Source URLs found";
    // populateSourceUrls([]); // Show "No iframe URLs found" message

    // const currentM3u8UrlInput = document.getElementById('currentM3u8UrlInput');
    if (elements.currentM3u8UrlInput) { elements.currentM3u8UrlInput.value = "Error fetching URLs"; }

    // const websiteLanguage = document.getElementById('websiteLanguage');
    if (elements.websiteLanguage) elements.websiteLanguage.value = "Unknown";

    // const infringingUrlContainer = document.getElementById('infringingUrlContainer');
    if (elements.infringingUrlContainer) elements.infringingUrlContainer.style.display = "block";

    // const currentInfringingUrlInput = document.getElementById('currentInfringingUrlInput');
    if (elements.currentInfringingUrlInput) elements.currentInfringingUrlInput.value = "Unable to fetch";

    // Clear DDL Index 1 on error
    const ddlInput1 = document.getElementById("ddlInput1");
    if (ddlInput1) {
      ddlInput1.value = "";
      console.log("ðŸ”„ DDL Index 1 cleared due to URL fetch error");
    }
  }

  // Show Record Stream button only if in LIVE mode
  const currentPlatform = getCurrentPlatform();
  if (currentPlatform === PLATFORMS.LIVE && elements.recordStreamContainer) {
    elements.recordStreamContainer.style.display = "flex";
    console.log("âœ… Record Stream button shown (LIVE mode)");
  } else if (elements.recordStreamContainer) {
    elements.recordStreamContainer.style.display = "none";
    console.log("ðŸ”’ Record Stream button hidden (not LIVE mode)");
  }
}


/**
   * Get the selected source URL for form submission
   */
function getSelectedSourceUrl() {
  const raw = elements.currentSourceUrlInput?.value || '';
  const first = raw.split("\n").map(s => s.trim()).find(Boolean) || '';
  return first;
}


/**
 * Sync DDL Index 1 with source URLs
 */
function syncDDLIndex1WithSourceUrls() {
  const ddlInput1 = document.getElementById("ddlInput1");
  if (!ddlInput1) return;

  const m3u8Value = elements.currentM3u8UrlInput.value.trim();
  const sourceValue = getSelectedSourceUrl();

  const isSourceValid = sourceValue &&
    sourceValue !== "No iframe URLs found" &&
    sourceValue !== "No iframe or stream URLs found" &&
    sourceValue !== "Loading..." &&
    sourceValue !== "Error fetching URLs";

  const isM3u8Valid = m3u8Value &&
    m3u8Value !== "No HLS URLs found" &&
    m3u8Value !== "Loading..." &&
    m3u8Value !== "Error fetching URLs";

  if (isSourceValid && isM3u8Valid) {
    ddlInput1.value = sourceValue;
    console.log("ðŸ”„ DDL Index 1 synced with selected source URL:", sourceValue);
  }
  else {
    ddlInput1.value = "";
    console.log("ðŸ”„ DDL Index 1 cleared (both M3U8 and Source URL required)");
  }
}

// ============ FORM SUBMISSION ============

/**
 * Submit form data to backend.
 *
 * High-level order:
 * 1. Build + validate form data.
 * 2. If recorded stream exists, verify it still matches current tab context.
 * 3. Upload recording to S3 (multipart).
 * 4. Attach only required upload fields to form payload.
 * 5. Submit final form payload.
 */
async function submitForm(screenshotBase64) {
  const submitButton = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);

  if (!submitButton) {
    console.error("Submit button not found");
    return;
  }

  try {
    // Set loading state
    setButtonState(submitButton, { text: "Submitting...", color: "gray", loading: true });

    // Get form data
    const platform = getCurrentPlatform();
    const formData = getFormData(platform, { userId: getUserId(), getSelectedSourceUrl });
    // Explicitly tell backend whether video was uploaded in this submission.
    formData.IsVideoUploaded = false;

    // Validate user input first so we do not upload video unnecessarily.
    const validation = await validateFormData(formData, platform);
    console.log("validation---------------", validation);
    if (!validation.isValid) {
      // Use error handler for validation
      errorHandler.handleValidation(validation, submitButton);
      return;
    }

    // If we have a recorded stream, ensure it belongs to THIS tab + url + platform.
    // This prevents accidentally attaching an old recording to a different report.
    const capturedRecording = getCapturedVideo();
    if (capturedRecording) {
      const [currentTab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const isSameRecordingContext =
        currentTab?.id === capturedRecording.tabId &&
        currentTab?.url === capturedRecording.tabUrl &&
        platform === capturedRecording.platform;

      if (!isSameRecordingContext) {
        // Hard safety rule: stale recording is immediately removed.
        setCapturedVideo(null);
        clearRecordingInfo();
        showError('Recorded video was cleared because tab or platform changed. Please record again for this page.');
        setButtonState(submitButton, {
          text: 'Recording Cleared',
          color: 'red',
          resetAfter: 1800
        });
        return;
      }

      setButtonState(submitButton, { text: "Uploading Video...", color: "orange", loading: true });

      try {
        // Upload happens ONLY on submit: background streams 10MB slices from page memory.
        const uploadResult = await chrome.runtime.sendMessage({
          type: 'UPLOAD_CAPTURED_RECORDING',
          filename: capturedRecording.filename,
          contentType: capturedRecording.mimeType
        });
        if (!uploadResult?.success) {
          throw new Error(uploadResult?.error || 'Failed to upload streamed recording');
        }

        // Helpful debug: inspect exact shape returned by background upload handler.
        console.log('[MSE][POPUP] uploadResult:', uploadResult);

        // Keep only required video fields in payload.
        if (uploadResult.key) {
          formData.s3Key = uploadResult.key;
        }
        formData.IsVideoUploaded = true;


        // Clear local recording after successful upload to avoid duplicate submissions.
        setCapturedVideo(null);
        clearRecordingInfo();
      } catch (uploadError) {
        console.error('Recording upload failed:', uploadError);
        showError(uploadError?.message || "Failed to upload recording");
        setButtonState(submitButton, {
          text: "Video Upload Failed",
          color: "red",
          resetAfter: 1800
        });
        return;
      }
    }


    console.log("formData---------------", formData);

    // Submit to backend
    const result = await submitDiscoveryData(formData, screenshotBase64, platform);
    console.log("result---------------", result);

    if (result.success) {
      // Check if it's a partial success (some URLs failed)
      if (result.partialSuccess) {
        // Show success message with warning about failed URLs
        if (result.message) {
          // showSuccess(result.message);
          console.log("----------------", result.message)
          showError(result.message);
        } else if (result.errorMessages) {
          showError("Partial success - some URLs failed", result.errorMessages);
        }
        setButtonState(submitButton, {
          text: "Partial Success",
          color: "orange",
          resetAfter: 3000
        });
      } else {
        // Full success
        showSuccess("Data saved successfully!");
        setButtonState(submitButton, {
          text: "Success!",
          color: "green",
          resetAfter: 2000
        });
      }
      // setTimeout(() => {
      //   window.close();
      // }, 2500);
    }
    else {
      showError(result.error || "Error saving data", result.errorMessages);
      setButtonState(submitButton, {
        text: "Submission Failed",
        color: "red",
        resetAfter: 1500
      });
    }
  } catch (error) {
    errorHandler.handleNetwork(error, 'submitForm');
    setButtonState(submitButton, {
      text: "Network Error",
      color: "red",
      resetAfter: 1500
    });
  }
}

// ============ MAIN INITIALIZATION ============

/**
 * Initialize the popup
 */
async function initializePopup() {
  console.log("ðŸš€ Initializing popup...");

  try {
    // Check login and load data and setup event listeners
    await checkLogin();

    // Initialize default values
    await initializeDefaultValues();

    // Initialize keyword default (now handled in setupEventListeners)
    await setupKeywordDefault();

    // Initialize DDL domain extraction
    initializeDDLDomainExtraction();

    // Setup word counters
    setupWordCounter('keywordInput', 50);
    setupWordCounter('noteInput', 50);

    // Check if MSE recording is active and restore button UI
    await checkRecordingState();

    console.log("âœ… Popup initialized successfully");
  } catch (error) {
    console.error("âŒ Popup initialization failed:", error);
    showError("Failed to initialize popup. Please refresh and try again.");
  }
}

/**
 * Setup all event listeners - Centralized approach for better maintainability
 */
function setupEventListeners() {
  setupGlobalListeners();
  setupFeatureListeners();
}

/**
 * Setup global UI listeners (close buttons, navigation, etc.)
 */
function setupGlobalListeners() {
  // Error close button
  const errorCloseBtn = document.getElementById('error-close-btn');
  if (errorCloseBtn) {
    errorCloseBtn.addEventListener('click', hideErrorContainer);
  }
}

/**
 * Setup feature-specific listeners
 */
function setupFeatureListeners() {
  setupUrlListeners();
  setupKeywordListeners();
  setupFormListeners();
  setupEditButtons();
  // Pass displayUi so toggle.js doesn't need to import dom.js (avoids circular dep)
  setupLiveVodListener(displayUi);
  setupRecordStreamListeners();
}

/**
 * Update the URL counter display
 */
function updateUrlCount() {
  const input = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT);
  const counter = document.getElementById('urlCounter');

  if (!input || !counter) return;

  const tokens = input.value.split(/[\s\n]+/).filter(t => t.trim().length > 0 && isValidUrlOrDomain(t));
  counter.textContent = `${tokens.length}`;
}

/**
 * Handle pasting into the Extra Source URLs input
 * Filters for valid URLs, ensures HTTPS if no protocol, and separates by newlines
 */
function handlePasteInExtraSourceUrls(event) {
  event.preventDefault();
  const text = (event.clipboardData || window.clipboardData)?.getData("text");
  if (!text) return;

  // Split by whitespace/newlines to find potential URLs
  const tokens = text.split(/[\s\n]+/);
  const validUrls = [];

  for (const token of tokens) {
    if (isValidUrlOrDomain(token)) {
      let url = token.trim();

      // Ensure protocol is present
      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'https://' + url;
      }

      validUrls.push(url);
    }
  }

  if (validUrls.length > 0) {
    const input = event.target;
    // Append instead of replace if shift key held? No, standard paste behavior.
    const joinedUrls = validUrls.join('\n') + '\n'; // Add newline at end for next entry

    // Insert text at cursor
    const start = input.selectionStart || 0;
    const end = input.selectionEnd || 0;
    const currentVal = input.value;

    // Insert formatted URLs
    input.value = currentVal.substring(0, start) + joinedUrls + currentVal.substring(end);

    // Update cursor position
    const newCursorPos = start + joinedUrls.length;
    input.selectionStart = input.selectionEnd = newCursorPos;

    // Trigger input event for auto-resize or validation
    input.dispatchEvent(new Event('input'));
  }
}

/**
 * Setup URL-related listeners
 */
function setupUrlListeners() {
  // Get URLs button
  const getUrlsBtn = document.getElementById('getUrlsBtn');
  if (getUrlsBtn) {
    getUrlsBtn.addEventListener('click', getUrlsFromPage);
  }

  // Add listener for pasting into the URL box
  if (elements.youtubeUrlList) {
    elements.youtubeUrlList.addEventListener('paste', handlePasteInUrlBox);
  }

  // Add listener for pasting into Extra Source URLs
  const extraSourceInput = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT);
  if (extraSourceInput) {
    extraSourceInput.addEventListener('paste', handlePasteInExtraSourceUrls);
    extraSourceInput.addEventListener('input', updateUrlCount); // Update count on any input
  }
}

/**
 * Setup keyword-related listeners
 */
function setupKeywordListeners() {
  const keywordInput = document.getElementById("keywordInput");
  if (keywordInput) {
    keywordInput.addEventListener("input", updateKeywordButtonVisibility);
  }
}

/**
 * Setup form-related listeners
 */
function setupFormListeners() {
  const submitBtn = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
  if (!submitBtn) return;

  submitBtn.onclick = async () => {
    const platform = getCurrentPlatform();

    if (isSportsPlatform(platform)) {
      await submitForm(getScreenshot());
      return;
    }

    if (isSocialPlatform(platform)) {
      if (isToggled()) {
        await submitForm(getScreenshot());
      } else {
        await submitYoutubeForm(platform);
      }
    }
  };
}

async function submitYoutubeForm(platform) {
  const submitButton = document.getElementById('sendToMediaScan');
  if (!submitButton) {
    console.error("Submit button not found");
    return;
  }
  try {
    // Wrap chrome.tabs.query in a Promise so we can await it
    const tabs = await new Promise(resolve => {
      chrome.tabs.query({ active: true, currentWindow: true }, resolve);
    });
    const currentTabId = tabs[0]?.id;
    const formData = getFormData(platform, { userId: getUserId(), getSelectedSourceUrl });
    console.log("formData---------------", formData);
    const validation = await validateFormData(formData, platform);;
    console.log("validation---------------", validation);
    if (!validation.isValid) {
      // Handle missing fields
      if (validation.missingFields.length > 0) {
        const firstMissing = validation.missingFields[0];
        showError(`Please fill the field: ${firstMissing}`);
        setButtonState(submitButton, { text: "Field Missing", color: "red", shake: true, resetAfter: 1500 });
        return;
      }

      // Handle invalid fields
      if (validation.invalidFields.length > 0) {
        const firstInvalid = validation.invalidFields[0];
        showError(firstInvalid.message);
        setButtonState(submitButton, { text: firstInvalid.field === 'sourceUrl' ? "Invalid Source URL" : "Invalid URL Format", color: "red", shake: true, resetAfter: 1500 });
        return;
      }
    }
    chrome.runtime.sendMessage({ action: "openAndCapture", platform, originalTabId: currentTabId, formData });

  } catch (error) {
    console.error("âš ï¸ Network error:", error);
    showError("Network error. Please try again.");
  }
};



// ============ EDIT BUTTON FUNCTIONALITY for SOURCE URL AND M3U8 URL ============


/**
 * Setup all edit buttons for the application
 */
function setupEditButtons() {
  // Setup M3U8 URL edit button
  createEditButtonHandler(elements.editM3u8UrlBtn, elements.currentM3u8UrlInput, "M3U8 URL");

  // Setup source URL edit button (single textarea only)
  createEditButtonHandler(elements.editSourceUrlBtn, elements.currentSourceUrlInput, "Source URL");

  // Setup Add Source URL Button
  const addSourceBtn = document.getElementById(ELEMENT_IDS.ADD_SOURCE_URL_BTN);
  if (addSourceBtn) {
    addSourceBtn.addEventListener("click", () => {
      const container = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_CONTAINER);
      const input = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT);
      if (container) {
        const isHidden = container.style.display === "none";
        container.style.display = isHidden ? "flex" : "none";
        addSourceBtn.textContent = isHidden ? "-" : "+";
        if (isHidden && input) input.focus();
      }
    });
  }
}

/**
 * Setup individual edit button with toggle functionality
 */
function createEditButtonHandler(button, input, label) {
  button.addEventListener("click", () => {
    const isReadOnly = input.hasAttribute("readonly");
    if (isReadOnly) {
      // Enter edit mode
      input.removeAttribute("readonly");
      input.style.background = "#fff";
      input.style.borderColor = "#1a73e8";
      input.style.boxShadow = "0 0 0 2px rgba(26, 115, 232, 0.2)";
      button.textContent = "...";
      button.style.background = "#28a745";
      button.style.transform = "scale(1.05)";

      // Focus the input
      input.focus();
      if (input === elements.currentSourceUrlInput || input === elements.currentM3u8UrlInput) {
        adjustTextareaRows(input, 1, 3);
      }

      console.log(`âœï¸ ${label} entered edit mode`);
    } else {
      // Exit edit mode
      input.setAttribute("readonly", true);
      input.style.background = "#f9f9f9";
      input.style.borderColor = "#ccc";
      input.style.boxShadow = "none";
      button.textContent = "Edit";
      button.style.background = "#13356e";
      button.style.transform = "scale(1)";

      console.log(`${label} updated:`, input.value);

      // If this is the M3U8 URL or Source URL, sync DDL Index 
      if (input === elements.currentM3u8UrlInput || input === elements.currentSourceUrlInput) {
        syncDDLIndex1WithSourceUrls();
      }

      setTimeout(refreshScreenshot, 200);
    }
  });

  // Auto-exit edit mode when user presses Enter or clicks outside
  input.addEventListener("blur", () => {
    if (!input.hasAttribute("readonly")) {
      console.log("Blur event triggered------------");
      // Simulate button click to exit edit mode
      button.click();

    }
  });
}

/**
 * Setup Record Stream Button Listeners
 */
function setupRecordStreamListeners() {
  // Record Stream Button Click Handler
  const recordBtn = document.getElementById('recordBtn');
  if (recordBtn) {
    if (recordBtn.dataset.boundRecordClick === '1') return;
    recordBtn.dataset.boundRecordClick = '1';

    recordBtn.addEventListener('click', async () => {
      await handleRecordStream();
    });
  }

}

// ============ STARTUP ============

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', initializePopup);
