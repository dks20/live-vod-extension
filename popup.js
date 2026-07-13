// ============================================================
// popup.js — Main entry point for the extension popup.
//
// What this file does:
//  1. Checks if the user is logged in and loads dropdown data.
//  2. Detects which platform the active tab belongs to and shows the right UI.
//  3. Handles tab switches so the popup updates automatically.
//  4. Wires up all button clicks, paste events, and form submission.
// ============================================================


// ============================================================
// IMPORTS
// ============================================================

import { checkLoginStatus, fetchDropdownData, submitDiscoveryData, validateURLs } from './api.js';

// All constants, state, and platform helpers come from a single config import
import { ELEMENT_IDS, UI_MESSAGES, ERROR_MESSAGES, DROPDOWN_TYPES, MAX_URLS_LIMIT } from './js/config.js';
import { PLATFORMS, isSocialPlatform, isSportsPlatform, isMarketplacePlatform, getPlatformConfig, identifyPlatformFromUrl } from './js/platforms.js';
import {
  setUserId, getUserId,
  getCurrentPlatform, setCurrentPlatform,
  isToggled, setToggled,
  getScreenshot,
  getCapturedVideo, setCapturedVideo, getAllCapturedVideos
} from './js/state.js';
import { captureScreenshotWithRetry, getSystemTimeUTC } from './js/modules/screenshots.js';
import { addTextOverlay } from './js/utils/ui.js';

import {
  displayErrorMessage as showError,
  displaySuccessMessage as showSuccess,
  setButtonState,
  hideLoadingMessage,
  hideErrorContainer
} from './js/utils/ui.js';

import { getCachedLoginData, cacheLoginData, addJob, getAllJobs, clearAllJobs } from './js/utils/storage.js';

import {
  validateFormData,
  setupWordCounterForInput as setupWordCounter,
  isValidUrlOrDomain
} from './js/utils/validation.js';

import {
  loadDropdownData,
  initializeAllDropdowns,
  initializeDefaultValues,
  getSelectedValue,
  autoSelectDropdownByName,
  refreshAllDropdownStyles,
  clearDropdownSelection,
  restoreAudioLanguageDefault
} from './js/modules/dropdowns.js';

import { refreshScreenshot } from './js/modules/screenshots.js';
import {
  addSession,
  handleRecordForSession,
  checkAllSessionStates,
  uploadCurrentSession,
  updateSessionPanelVisibility,
  setSessionPreview
} from './js/modules/capture.js';


import {
  elements,
  hideElements, showElements,
  toggleGroupDisplay,
  displayUi,
  adjustTextareaRows,
  initializeDDLDomainExtraction,
  syncDDLIndex1WithSourceUrls,
  clearFormInputs
} from './js/modules/dom.js';
import {
  toggleMediaScanButton,
  updateUrlCounts,
  populateSocialUrlList
} from './js/modules/urlList.js';

import { resetToggleToBatchMode, setupToggle, setupLiveVodListener } from './js/modules/toggle.js';
import { getFormData, setupKeywordDefault, updateKeywordButtonVisibility } from './js/modules/form.js';
import { autoFillMarketplaceFromAI } from './js/modules/aiExtractor.js';


// Cached screenshot for "same profile" mode — used when user chooses one shared
// screenshot for all URLs in a batch. Null until the user captures one.
let profileScreenshotDataUrl = null;

function getScreenshotMode() {
  const checked = document.querySelector('input[name="ssMode"]:checked');
  return checked ? checked.value : 'per-url';
}

// Reset to per-URL default and clear the capture card. Called on tab switch,
// Scan Page click, and after automation completes.
function resetScreenshotModeState() {
  const perUrlRadio = document.querySelector('input[name="ssMode"][value="per-url"]');
  if (perUrlRadio && !perUrlRadio.checked) {
    perUrlRadio.checked = true;
    perUrlRadio.dispatchEvent(new Event('change'));
  } else {
    const card = document.getElementById('oneForAllSection');
    if (card) card.style.display = 'none';
  }
  profileScreenshotDataUrl = null;
  const previewImg = document.getElementById('profileScreenshotPreview');
  if (previewImg) { previewImg.src = ''; previewImg.style.display = 'none'; }
  const urlDisplay = document.getElementById('profileUrlDisplay');
  if (urlDisplay) urlDisplay.textContent = '—';
}

// ============================================================
// ERROR HANDLER
// Centralises all error display logic so every part of the app
// shows errors the same way without repeating code.
// ============================================================

const errorHandler = {
  // Called when form validation fails — shows the first problem found
  handleValidation: (validation, btn) => {
    console.error("Validation Error:", validation);
    if (validation.missingFields?.length > 0) {
      showError(`Missing field: ${validation.missingFields[0]}`);
    } else if (validation.invalidFields?.length > 0) {
      showError(validation.invalidFields[0].message);
    } else {
      showError("Validation failed.");
    }
    if (btn) setButtonState(btn, { text: "Invalid", color: "red", resetAfter: 2000 });
  },

  // Called when the user is not logged in
  handleAuth: (msg) => {
    console.error("Auth Error:", msg);
    showError(msg);
  },

  // Called when an API/network call fails
  handleNetwork: (error, context) => {
    console.error(`Network Error in ${context}:`, error);
    showError("Network error occurred.");
  }
};


// ============================================================
// TOGGLE CALLBACKS
// toggle.js needs access to several functions from this file.
// We pass them in as a callbacks object to avoid circular imports.
// ============================================================

// Returns a fresh callbacks object — call this each time you set up the toggle
const buildToggleCallbacks = () => ({
  getFormData: (platform) => getFormData(platform, { userId: getUserId(), getSelectedSourceUrl }),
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
  showErrorMessage: showError  // toggle.js expects this key; both point to same function
});

// ============================================================
// SCAN SCREEN HELPER
// Resets the popup to its neutral "Scan Page" state.
// Called on tab change and on initial load.
// ============================================================

function showScanScreen() {
  elements.urlCaptureSection.style.display = 'none';
  elements.formSection.style.display = 'none';
  if (elements.liveVodContainer) elements.liveVodContainer.style.display = 'none';
  elements.scanPageSection.style.display = 'block';
  const rescanRow = document.getElementById("rescanMarketplaceRow");
  if (rescanRow) rescanRow.style.display = "none";
}


let currentUrl = null;
let currentTabId = null;

async function performScan() {
  if (!currentUrl || !currentTabId) return;
  console.log(`[SCAN] Performing page analysis for: ${currentUrl}`);

  try {
    // Clear old inputs and screenshots from previous scans first
    clearFormInputs({ onSetupKeywordDefault: setupKeywordDefault });

    // Reset the screenshot mode toggle so a one-for-all capture from the
    // previous page doesn't carry over (it would be from the wrong profile).
    resetScreenshotModeState();

    // Restore audio language default (if set). clearFormInputs wipes it,
    // so we put it back before drawing the UI for the new platform.
    await restoreAudioLanguageDefault();

    elements.scanPageSection.style.display = 'none';

    let platform = identifyPlatformFromUrl(currentUrl) || PLATFORMS.VOD;
    if (isSportsPlatform(platform) && elements.liveVodToggle?.checked) {
      platform = PLATFORMS.LIVE;
    }
    setCurrentPlatform(platform, 'performScan:detected');

    // VOD/LIVE toggle is only relevant for Sports platforms
    if (elements.liveVodContainer) {
      elements.liveVodContainer.style.display = isSportsPlatform(platform) ? 'flex' : 'none';
    }

    // Display correct UI for this platform
    displayUi(platform, currentUrl);

    // Show form/URL sections
    elements.urlCaptureSection.style.display = 'block';
    elements.formSection.style.display = 'block';

    const rescanRow = document.getElementById("rescanMarketplaceRow");
    if (rescanRow) rescanRow.style.display = "none";

    if (isSocialPlatform(platform)) {
      const urls = await getAllJobs(platform);
      populateSocialUrlList(urls, platform);
      await setupToggle(currentUrl, buildToggleCallbacks(), UI_MESSAGES);
      resetToggleToBatchMode(UI_MESSAGES);
    } else if (isSportsPlatform(platform)) {
      await getUrlsFromPage();
    } else if (isMarketplacePlatform(platform)) {
      if (elements.currentInfringingUrlInput) {
        elements.currentInfringingUrlInput.value = currentUrl;
      }
      if (rescanRow) rescanRow.style.display = "block";
      // Generic auto-fill — works for all marketplaces using selectors in marketplace-selectors.json.
      await autoFillMarketplaceFromAI();
      await refreshScreenshot();
    }

    await checkAllSessionStates(); // updates the status of any video/stream recording sessions on active tabs from storage.
    updateSessionPanelVisibility(); // shows or hides the active streams panel block at the top based on active recordings.
    refreshAllDropdownStyles();
  } catch (error) {
    console.error('Error during Scan Page execution:', error);
    showError('Failed to analyze the page. Please try again.');
  }
}


async function handleTabContextChange(tabId, url) {
  console.log(`Tab changed → ${tabId}: ${url}`);

  try {
    // If auth cache is gone, there is no safe state to refresh against.
    const cached = await getCachedLoginData();
    if (!cached.isCacheValid) { console.log('Cache invalid, skipping tab change'); return; }

    const userId = getUserId();
    if (!userId) { console.log('No user, skipping tab change'); return; }

    currentUrl = url;
    currentTabId = tabId;

    // Clear old form values so they don't leak into the next page/scan
    clearFormInputs({ onSetupKeywordDefault: setupKeywordDefault });

    // Reset the screenshot mode toggle so stale one-for-all state from the
    // previous page (captured screenshot, profile URL) doesn't carry over.
    resetScreenshotModeState();

    // Reset to Scan Screen — hides form, sections, and sports-only toggle
    showScanScreen();
    if (elements.currentInfringingUrlInput) {
      elements.currentInfringingUrlInput.value = 'Loading...';
    }

    // updates the status of any video/stream recording sessions on active tabs from storage.
    await checkAllSessionStates();
    // shows or hides the active streams panel block at the top based on active recordings.
    updateSessionPanelVisibility();
  } catch (error) {
    console.error('Error handling tab change:', error);
    showError('Failed to refresh panel. Please try again.');
  }
}

// Listen for messages sent from the background script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'TAB_CHANGED') {
    handleTabContextChange(message.tabId, message.url);
    sendResponse({ received: true });
  }

  if (message.type === 'VIDEO_PREVIEW_READY') {
    const tabId = sender.tab?.id;
    if (tabId) {
      setSessionPreview(tabId, message.previewUrl);
    } else {
      showVideoPreview(message.previewUrl);
    }
    sendResponse({ received: true });
  }

  if (message.type === 'AUTOMATION_BLOCKED') {
    showError('⏹ ' + (message.reason || 'Stop all stream recordings before running automation.'));
    sendResponse({ received: true });
  }

  if (message.type === 'AUTOMATION_COMPLETE') {
    const ok = message.successCount || 0;
    const fail = message.failureCount || 0;
    const btn = document.getElementById('sendToMediaScan');
    if (fail === 0 && ok > 0) {
      showSuccess(`${ok} URL${ok === 1 ? '' : 's'} sent successfully.`);
      if (btn) setButtonState(btn, { text: "Success!", color: "green", resetAfter: 2500 });
    } else if (ok > 0 && fail > 0) {
      showError(`${ok} done, ${fail} failed. See the URL list for failed rows.`);
      if (btn) setButtonState(btn, { text: "Partial Success", color: "orange", resetAfter: 3000 });
    } else {
      showError(`All ${fail} URL${fail === 1 ? '' : 's'} failed.`);
      if (btn) setButtonState(btn, { text: "Failed", color: "red", resetAfter: 2500 });
    }

    // Refresh the URL list, then reset the screenshot mode toggle so the next
    // batch starts clean on "Each URL" with no leftover capture state.
    (async () => {
      const platform = message.platform || getCurrentPlatform();
      if (isSocialPlatform(platform)) {
        const remaining = await getAllJobs(platform);
        populateSocialUrlList(remaining, platform);
      }
      resetScreenshotModeState();
    })();
    sendResponse({ received: true });
  }

  return true; // keeps the message channel open for async responses
});

console.log('Tab change listener registered');

// Shows a video preview in the popup (used when tabId is not available)
function showVideoPreview(previewUrl) {
  const container = document.getElementById('videoPreviewContainer');
  const video = document.getElementById('previewVideo');
  const closeBtn = document.getElementById('closePreviewBtn');
  if (!container || !video || !closeBtn) return;

  video.src = previewUrl;
  container.style.display = 'block';

  // Clean up the blob URL when the user closes the preview
  closeBtn.onclick = () => {
    container.style.display = 'none';
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(previewUrl);
  };
}


// ============================================================
// LOGIN & AUTHENTICATION
// Checks if the user is already logged in (via cache).
// If not, fetches fresh credentials from the server.
// ============================================================

async function checkLogin() {
  console.log("[AUTH] Checking login...");

  const cached = await getCachedLoginData();
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeUrl = activeTab?.url || '';

  if (cached.isCacheValid) {
    console.log("[OK] Using cached login data");
    setUserId(cached.loginInfo.userId, 'checkLogin:cached');

    currentUrl = activeUrl;
    currentTabId = activeTab?.id || null;

    initializeAllDropdowns();
    setupEventListeners();
    loadDropdownData(cached.dropdownData);

    // Initial state: Scan Screen (hide VOD toggle until platform is known)
    showScanScreen();

    await checkAllSessionStates(); // updates recording sessions on active tabs
    updateSessionPanelVisibility(); // shows/hides the streams panel
    return;
  }

  // No valid cache — fetch from server
  showSuccess(UI_MESSAGES.CHECKING_LOGIN, 0);

  try {
    console.log("[SYNC] Fetching fresh login data...");
    const loginResult = await checkLoginStatus();
    console.log("Login result:", loginResult);

    if (loginResult.success) {
      showSuccess("Logged in successfully!", 5000);
      setUserId(loginResult.userId, 'checkLogin:fresh');

      currentUrl = activeUrl;
      currentTabId = activeTab?.id || null;

      const dropdownResult = await fetchDropdownData();

      if (dropdownResult.success) {
        console.log('[OK] Dropdown data loaded');
        await cacheLoginData(getUserId(), dropdownResult.data);
        initializeAllDropdowns();
        setupEventListeners();
        loadDropdownData(dropdownResult.data);

        // Initial state: Scan Screen (hide VOD toggle until platform is known)
        showScanScreen();

        await checkAllSessionStates(); // updates recording sessions on active tabs
        updateSessionPanelVisibility(); // shows/hides the streams panel
      } else {
        showError(`Failed to load dropdown data: ${dropdownResult.error}`);
      }

    } else {
      console.log("[ERROR] Not logged in");
      setUserId(null, 'checkLogin:notLoggedIn');
      hideLoadingMessage();
      errorHandler.handleAuth(ERROR_MESSAGES.NOT_LOGGED_IN);
    }
  } catch (error) {
    errorHandler.handleNetwork(error, 'checkLogin');
  }
}


// ============================================================
// PASTE URLS INTO THE SOCIAL URL BOX
// When the user pastes text into the URL list box, we extract
// valid platform URLs, deduplicate, save, and refresh the list.
// ============================================================

async function handlePasteInUrlBox(event) {
  event.preventDefault();

  const text = (event.clipboardData || window.clipboardData)?.getData("text")?.trim();
  if (!text) return;

  const platform = getCurrentPlatform()?.toLowerCase() || PLATFORMS.YOUTUBE;
  const config = getPlatformConfig(platform);
  const regex = config?.urlExtractionRegex;

  if (!regex) {
    showError(`Unsupported platform for pasting: ${platform}`, 2500);
    return;
  }

  // Find all matching URLs in the pasted text
  const matches = [...text.matchAll(regex)];
  if (!matches.length) {
    showError(`No valid ${platform} URLs found in pasted text.`, 2500);
    return;
  }

  // Normalise and deduplicate using the platform's own normalizer
  const newUrls = [...new Set(matches.map(m => config.normalizeUrlMatch(m)))];

  try {
    const existingJobs = await getAllJobs(platform);
    const existingUrlSet = new Set(existingJobs.map(job => job.url));
    const currentCount = existingJobs.length;
    const remainingSlots = MAX_URLS_LIMIT - currentCount;

    if (remainingSlots <= 0) {
      showError(`Limit reached: You already have ${MAX_URLS_LIMIT} URLs. Please process them before adding more.`, 3500);
      event.target.innerText = "";
      return;
    }

    // Skip URLs that are already in the list
    const uniqueNewUrls = newUrls.filter(url => !existingUrlSet.has(url));

    if (uniqueNewUrls.length === 0) {
      showSuccess(`All pasted ${platform} URLs already exist.`, 2500);
      event.target.innerText = "";
      return;
    }

    // Slice to fit within the remaining slots (hard limit of MAX_URLS_LIMIT total)
    const urlsToAdd = uniqueNewUrls.slice(0, remainingSlots);
    const discardedCount = uniqueNewUrls.length - urlsToAdd.length;

    // Save all allowed new URLs in the order they were pasted
    for (const url of urlsToAdd) {
      await addJob(url, platform);
    }

    // Refresh the list and scroll to the bottom
    const updatedJobs = await getAllJobs(platform);
    populateSocialUrlList(updatedJobs, platform);
    elements.socialUrlList.scrollTo({ top: elements.socialUrlList.scrollHeight, behavior: "smooth" });

    if (discardedCount > 0) {
      showSuccess(`Added ${urlsToAdd.length} new ${platform} URL(s). ${discardedCount} URL(s) discarded to stay under the ${MAX_URLS_LIMIT} limit.`, 4000);
    } else {
      showSuccess(`Added ${urlsToAdd.length} new ${platform} URL(s).`, 3000);
    }

  } catch (error) {
    console.error(`Error processing pasted ${platform} URLs:`, error);
    showError(`Failed to process ${platform} URLs.`, 3000);
  }

  event.target.innerText = ""; // clear the paste box
}


// ============================================================
// CLEAR ALL URLs (Social Media)
// Asks the user to confirm, then wipes every URL for the
// current platform from IndexedDB and refreshes the list.
// ============================================================

async function handleClearAllUrls() {
  const platform = getCurrentPlatform()?.toLowerCase();
  if (!platform) return;

  // Get the current count so we can mention it in the prompt
  const jobs = await getAllJobs(platform);
  if (!jobs.length) {
    showError(`No ${platform} URLs to clear.`, 2000);
    return;
  }

  // Confirm before deleting
  const confirmed = confirm(`Delete all ${jobs.length} ${platform} URL(s)?\n\nThis cannot be undone.`);
  if (!confirmed) return;

  try {
    await clearAllJobs(platform);
    populateSocialUrlList([], platform); // empty the list in the UI
    showSuccess(`All ${platform} URLs cleared.`, 2500);
  } catch (err) {
    console.error('[CLEAR ALL] Failed:', err);
    showError('Failed to clear URLs. Please try again.', 2500);
  }
}


// Scans the active tab for iframe, M3U8, TS, and FLV stream URLs.
// Called when the user clicks "Get URLs".
// ============================================================

async function getUrlsFromPage() {
  try {
    console.log("[SCAN] Scanning page for stream URLs...");

    // Remember the previous values so we know if anything changed 
    const prevSourceUrl = elements.currentSourceUrlInput.value;
    const prevM3u8Url = elements.currentM3u8UrlInput.value;

    // Set the infringing URL to the active tab's URL
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    elements.currentInfringingUrlInput.value = tab.url;
    console.log("Active tab URL:", tab.url);

    try {
      // Ask the background script for any media found on this tab
      const data = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { action: "getCurrentStream", tabUrl: tab.url, tabId: tab.id },
          (response) => resolve(response || {})
        );
      });

      console.log("[DATA] Stream data from background:", data);

      // Safety check: only use data if it's for the exact tab we're on
      if (data.tabUrl !== tab.url) {
        elements.currentSourceUrlInput.value = "No iframe URLs found";
        elements.currentM3u8UrlInput.value = "No HLS URLs found";
        return;
      }

      const { iframeSrc: iframe, m3u8, ts, flv, language = "Unknown" } = data;

      // Auto-select the website language dropdown if we can detect it
      if (language && language !== "Unknown") autoSelectDropdownByName(DROPDOWN_TYPES.WEBSITE_LANGUAGE, language);

      if (m3u8 || ts) {
        // HLS or TS stream found
        elements.currentSourceUrlInput.value = iframe || "No iframe URLs found";
        elements.currentM3u8UrlInput.value = m3u8 || ts || "No HLS URLs found";
      } else if (flv) {
        // FLV stream found
        elements.currentSourceUrlInput.value = flv;
        elements.currentM3u8UrlInput.value = "No HLS URLs found";
      } else {
        // Nothing found
        elements.currentSourceUrlInput.value = "No iframe or stream URLs found";
        elements.currentM3u8UrlInput.value = "No HLS URLs found";
      }

      adjustTextareaRows(elements.currentSourceUrlInput, 1, 3);
      adjustTextareaRows(elements.currentM3u8UrlInput, 1, 3);

      // Sync DDL Index 1 with the new source URL
      syncDDLIndex1WithSourceUrls();

      // Only refresh the screenshot if something actually changed
      const urlsChanged = prevSourceUrl !== elements.currentSourceUrlInput.value
        || prevM3u8Url !== elements.currentM3u8UrlInput.value;
      if (urlsChanged) await refreshScreenshot();

    } catch (error) {
      console.error("[MSE] Error reading stream data:", error);
    }

  } catch (error) {
    // Outer error: the tab query itself failed
    console.error("[MSE] Failed to get URLs from page:", error);
    if (elements.currentSourceUrlInput) elements.currentSourceUrlInput.value = "No Source URLs found";
    if (elements.currentM3u8UrlInput) elements.currentM3u8UrlInput.value = "Error fetching URLs";
    if (elements.websiteLanguage) elements.websiteLanguage.value = "Unknown";
    if (elements.currentInfringingUrlInput) elements.currentInfringingUrlInput.value = "Unable to fetch";
  }

  // Refresh multi-stream session state after scanning
  await checkAllSessionStates(); // updates the status of any video/stream recording sessions on active tabs from storage.
  updateSessionPanelVisibility(); // shows or hides the active streams panel block at the top based on active recordings.
}

// Returns the first source URL from the (possibly multi-line) source input
function getSelectedSourceUrl() {
  const raw = elements.currentSourceUrlInput?.value || '';
  return raw.split("\n").map(s => s.trim()).find(Boolean) || '';
}


// ============================================================
// FORM SUBMISSION — SPORTS & MARKETPLACE
// Validates the form, optionally uploads a recorded video,
// then submits everything to the backend.
// ============================================================

async function submitForm(screenshotBase64) {
  const submitButton = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
  if (!submitButton) { console.error("Submit button not found"); return; }

  try {
    // Block submission if the current tab is still recording
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const currentTabId = activeTab?.id;
    if (currentTabId) {
      const stats = await chrome.runtime.sendMessage({ type: 'GET_STATS', tabId: currentTabId }).catch(() => null);
      if (stats?.recording) {
        showError('Stop recording on this tab before submitting to Mediascan.');
        setButtonState(submitButton, { text: 'Recording in Progress', color: 'red', resetAfter: 1800 });
        return;
      }
    }

    setButtonState(submitButton, { text: "Submitting...", color: "gray", loading: true });

    // Collect and validate form data
    const platform = getCurrentPlatform();
    const formData = getFormData(platform, { userId: getUserId(), getSelectedSourceUrl });
    formData.IsVideoUploaded = false;

    const validation = await validateFormData(formData, platform);
    if (!validation.isValid) {
      errorHandler.handleValidation(validation, submitButton);
      return;
    }

    // If a video was recorded on this tab, upload it first
    const capturedVideo = currentTabId ? getCapturedVideo(currentTabId) : null;
    if (capturedVideo) {
      setButtonState(submitButton, { text: 'Uploading video...', color: '#0f766e', loading: true });
      const upResult = await uploadCurrentSession(currentTabId);
      if (!upResult) {
        setButtonState(submitButton, { text: 'Upload Failed', color: 'red', resetAfter: 2000 });
        return;
      }
      if (upResult.key) formData.s3Key = upResult.key;
      formData.IsVideoUploaded = true;
    }

    console.log("Submitting form data:", formData);
    const result = await submitDiscoveryData(formData, screenshotBase64, platform);
    console.log("Submission result:", result);

    if (result.success) {
      if (result.partialSuccess) {
        // Some URLs were submitted but a few failed
        showError(result.message || "Partial success — some URLs failed");
        setButtonState(submitButton, { text: "Partial Success", color: "orange", resetAfter: 3000 });
      } else {
        showSuccess("Data saved successfully!");
        setButtonState(submitButton, { text: "Success!", color: "green", resetAfter: 2000 });
      }
    } else {
      showError(result.error || "Error saving data", result.errorMessages);
      setButtonState(submitButton, { text: "Submission Failed", color: "red", resetAfter: 1500 });
    }

  } catch (error) {
    errorHandler.handleNetwork(error, 'submitForm');
    setButtonState(submitButton, { text: "Network Error", color: "red", resetAfter: 1500 });
  }
}


// ============================================================
// FORM SUBMISSION — SOCIAL MEDIA (BATCH / AUTOMATION)
// Social media uses a different flow: it triggers the background
// script to open and capture URLs automatically.
// ============================================================

async function submitYoutubeForm(platform) {
  const submitButton = document.getElementById('sendToMediaScan');
  if (!submitButton) { console.error("Submit button not found"); return; }

  try {
    const tabs = await new Promise(resolve => chrome.tabs.query({ active: true, currentWindow: true }, resolve));
    const currentTabId = tabs[0]?.id;
    const formData = getFormData(platform, { userId: getUserId(), getSelectedSourceUrl });

    // Validate before doing anything else
    const validation = await validateFormData(formData, platform);
    if (!validation.isValid) {
      if (validation.missingFields.length > 0) {
        showError(`Please fill the field: ${validation.missingFields[0]}`);
        setButtonState(submitButton, { text: "Field Missing", color: "red", shake: true, resetAfter: 1500 });
        return;
      }
      if (validation.invalidFields.length > 0) {
        const firstInvalid = validation.invalidFields[0];
        showError(firstInvalid.message);
        setButtonState(submitButton, {
          text: firstInvalid.field === 'sourceUrl' ? "Invalid Source URL" : "Invalid URL Format",
          color: "red", shake: true, resetAfter: 1500
        });
        return;
      }
    }

    // Block if any stream is still being recorded
    const allStats = await chrome.runtime.sendMessage({ type: 'GET_ALL_STATS' }).catch(() => ({ statsByTabId: {} }));
    const anyRecording = Object.values(allStats?.statsByTabId || {}).some(s => s?.recording);

    if (anyRecording) {
      showError('⏹ Stop all stream recordings before running social media automation.');
      setButtonState(submitButton, { text: 'Recording Active', color: 'red', resetAfter: 2000 });
      return;
    }

    // Block if there are uploaded videos waiting to be submitted
    if (getAllCapturedVideos().length > 0) {
      showError('⬆ Please upload your recorded streams before running automation.');
      setButtonState(submitButton, { text: 'Upload Streams First', color: 'orange', resetAfter: 2500 });
      return;
    }

    const screenshotMode = getScreenshotMode();
    // Block submit if "same profile" is selected but no screenshot captured yet.
    if (screenshotMode === 'one-for-all' && !profileScreenshotDataUrl) {
      showError('Capture a profile screenshot first (one screenshot for all URLs).');
      setButtonState(submitButton, { text: 'Capture First', color: 'red', shake: true, resetAfter: 1500 });
      return;
    }

    // Start background automation. In "same profile" mode, pass the captured
    // screenshot so the background reuses it for every URL without navigation.
    setButtonState(submitButton, {
      text: screenshotMode === 'one-for-all' ? 'Sending…' : 'Starting…',
      color: 'orange',
      resetAfter: 3000
    });
    chrome.runtime.sendMessage({
      action: "openAndCapture",
      platform,
      originalTabId: currentTabId,
      formData,
      screenshotMode,
      sharedScreenshot: screenshotMode === 'one-for-all' ? profileScreenshotDataUrl : null,
    });

  } catch (error) {
    console.error("[WARN] Network error in submitYoutubeForm:", error);
    showError("Network error. Please try again.");
  }
}


// ============================================================
// EDIT BUTTONS (Source URL & M3U8 URL)
// Lets the user manually edit the auto-filled URL fields.
// ============================================================

function setupEditButtons() {
  createEditButtonHandler(elements.editM3u8UrlBtn, elements.currentM3u8UrlInput, "M3U8 URL");
  createEditButtonHandler(elements.editSourceUrlBtn, elements.currentSourceUrlInput, "Source URL");

  // The "+" button shows/hides the extra source URLs input
  const addSourceBtn = document.getElementById(ELEMENT_IDS.ADD_SOURCE_URL_BTN);
  if (addSourceBtn) {
    addSourceBtn.addEventListener("click", () => {
      const container = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_CONTAINER);
      const input = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT);
      if (!container) return;

      const isHidden = container.style.display === "none";
      container.style.display = isHidden ? "flex" : "none";
      addSourceBtn.textContent = isHidden ? "-" : "+";
      if (isHidden && input) input.focus();
    });
  }
}

// Toggles a URL input between read-only and editable states
function createEditButtonHandler(button, input, label) {
  button.addEventListener("click", () => {
    const isReadOnly = input.hasAttribute("readonly");

    if (isReadOnly) {
      // Enter edit mode — make field editable and highlight it
      input.removeAttribute("readonly");
      input.style.background = "#fff";
      input.style.borderColor = "#1a73e8";
      input.style.boxShadow = "0 0 0 2px rgba(26, 115, 232, 0.2)";
      button.textContent = "...";
      button.style.background = "#28a745";
      button.style.transform = "scale(1.05)";
      input.focus();

      if (input === elements.currentSourceUrlInput || input === elements.currentM3u8UrlInput) {
        adjustTextareaRows(input, 1, 3);
      }
      console.log(`[EDIT] ${label} edit mode ON`);

    } else {
      // Exit edit mode — lock field and restore styling
      input.setAttribute("readonly", true);
      input.style.background = "#f9f9f9";
      input.style.borderColor = "#ccc";
      input.style.boxShadow = "none";
      button.textContent = "Edit";
      button.style.background = "#ff9728";
      button.style.transform = "scale(1)";
      console.log(`${label} updated:`, input.value);

      // Keep DDL Index 1 in sync whenever source or M3U8 changes
      if (input === elements.currentM3u8UrlInput || input === elements.currentSourceUrlInput) {
        syncDDLIndex1WithSourceUrls();
      }

      // Re-take screenshot with the updated URL
      setTimeout(refreshScreenshot, 200);
    }
  });

  // Also exit edit mode when the user clicks away from the field
  input.addEventListener("blur", () => {
    if (!input.hasAttribute("readonly")) {
      button.click(); // simulate the edit button click to exit cleanly
    }
  });
}


// ============================================================
// EXTRA SOURCE URLS (paste handling)
// Handles pasting into the multi-URL source input field.
// Validates each token and inserts only proper URLs.
// ============================================================

function handlePasteInExtraSourceUrls(event) {
  event.preventDefault();
  const text = (event.clipboardData || window.clipboardData)?.getData("text");
  if (!text) return;

  // Split pasted text into tokens and keep only valid URLs
  const validUrls = text.split(/[\s\n]+/)
    .filter(token => isValidUrlOrDomain(token))
    .map(url => url.trim().startsWith('http') ? url.trim() : 'https://' + url.trim());

  if (!validUrls.length) return;

  // Insert the formatted URLs at the cursor position
  const input = event.target;
  const joined = validUrls.join('\n') + '\n';
  const start = input.selectionStart || 0;
  const end = input.selectionEnd || 0;
  input.value = input.value.substring(0, start) + joined + input.value.substring(end);
  input.selectionStart = input.selectionEnd = start + joined.length;

  input.dispatchEvent(new Event('input')); // trigger auto-resize / counter update
}

// Updates the small URL count badge next to the extra source URL input
function updateUrlCount() {
  const input = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT);
  const counter = document.getElementById('urlCounter');
  if (!input || !counter) return;

  const count = input.value.split(/[\s\n]+/).filter(t => t.trim() && isValidUrlOrDomain(t)).length;
  counter.textContent = `${count}`;
}


// ============================================================
// STREAM RECORDING (multi-stream sessions)
// Lets the user add new recording sessions via the "+" button.
// ============================================================

// Handles the Refresh Dropdown Data button click
function setupRefreshDropdownListener() {
  const refreshBtn = document.getElementById('refreshDropdownsBtn');
  if (!refreshBtn) return;

  refreshBtn.addEventListener('click', async () => {
    // 1. Set loading/spinner state on button
    setButtonState(refreshBtn, { text: "Refreshing...", color: "gray", loading: true });

    try {
      console.log("[REFRESH] Fetching fresh dropdown data...");
      // 2. Fetch fresh dropdown data from API
      const dropdownResult = await fetchDropdownData();

      if (dropdownResult.success) {
        console.log('[REFRESH] Dropdown data successfully fetched from server.');

        // 3. Cache the new data in local storage (updating the timestamp as well)
        // Overwriting the cache completely is the cleanest approach because:
        // - It's extremely fast (<2ms).
        // - It automatically handles deleted or modified backend data (no stale entries).
        await cacheLoginData(getUserId() || "unknown", dropdownResult.data);

        // 4. Populate the dropdown list items with the new data
        loadDropdownData(dropdownResult.data);

        // Re-apply styles/validation borders based on the new selections
        refreshAllDropdownStyles();

        // 5. Success feedback
        showSuccess("Dropdown data refreshed successfully!", 2000);
        setButtonState(refreshBtn, { text: "Refreshed!", color: "green", resetAfter: 1500 });
      } else {
        showError(`Failed to refresh dropdown data: ${dropdownResult.error}`);
        setButtonState(refreshBtn, { text: "Failed", color: "red", resetAfter: 1500 });
      }
    } catch (error) {
      console.error("[REFRESH] Failed to refresh dropdown data:", error);
      showError("Failed to connect to Mediascan server.");
      setButtonState(refreshBtn, { text: "Error", color: "red", resetAfter: 1500 });
    }
  });
}

function setupRecordStreamListeners() {
  const addStreamBtn = document.getElementById('addStreamBtn');
  if (!addStreamBtn || addStreamBtn.dataset.bound === '1') return;
  addStreamBtn.dataset.bound = '1'; // prevent double-binding

  // Hover highlight (CSP blocks inline event handlers in HTML)
  addStreamBtn.addEventListener('mouseenter', () => addStreamBtn.style.background = 'rgba(239,199,116,0.15)');
  addStreamBtn.addEventListener('mouseleave', () => addStreamBtn.style.background = 'transparent');

  // Click: register the active tab as a new stream recording session
  addStreamBtn.addEventListener('click', async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.url?.startsWith('chrome')) {
      showError('Cannot record a Chrome internal page. Switch to a video tab first.');
      return;
    }
    await addSession(tab.id, tab.title, tab.url);
  });
}

function setupMarketplaceRescanListener() {
  const btn = document.getElementById('rescanMarketplaceBtn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const originalText = btn.innerHTML;
    btn.innerHTML = "⟳ Re-scanning...";

    try {
      // Clear previous inputs first
      clearFormInputs({ onSetupKeywordDefault: setupKeywordDefault });
      // Restore default audio language
      await restoreAudioLanguageDefault();
      // Re-run DOM scraper autofill
      await autoFillMarketplaceFromAI();
      // Refresh the screenshot
      await refreshScreenshot();
      showSuccess("Page re-scraped successfully!");
    } catch (err) {
      console.error(err);
      showError("Re-scan failed.");
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalText;
    }
  });
}


// ============================================================
// EVENT LISTENERS SETUP
// All button/input listeners are wired up here after the popup loads.
// ============================================================

function setupEventListeners() {
  setupGlobalListeners();
  setupFeatureListeners();
}

// Global UI listeners (close buttons etc.)
function setupGlobalListeners() {
  const errorCloseBtn = document.getElementById('error-close-btn');
  if (errorCloseBtn) errorCloseBtn.addEventListener('click', hideErrorContainer);

  if (elements.scanPageBtn) {
    elements.scanPageBtn.addEventListener('click', performScan);
  }
}

// Feature-specific listeners grouped by area
function setupFeatureListeners() {
  setupUrlListeners();
  setupKeywordListeners();
  setupFormListeners();
  setupScreenshotModeListeners();
  setupEditButtons();
  setupLiveVodListener(displayUi, () => currentUrl); // pass displayUi + URL getter so toggle.js doesn't need to import dom.js or popup.js
  document.getElementById('liveVodToggle')?.addEventListener('change', updateSessionPanelVisibility);
  setupRecordStreamListeners();
  setupRefreshDropdownListener();
  setupMarketplaceRescanListener();
}


// URL-related listeners (Get URLs button, paste into list, extra source URLs)
function setupUrlListeners() {
  document.getElementById('refreshUrlsBtn')?.addEventListener('click', getUrlsFromPage);

  // "Clear All" button — appears in the URL counter bar above the list.
  // Uses event delegation because the button is re-created on every updateUrlCounts call.
  document.addEventListener('click', (e) => {
    if (e.target.closest('#clearAllUrlsBtn')) handleClearAllUrls();
  });

  if (elements.socialUrlList) {
    elements.socialUrlList.addEventListener('paste', handlePasteInUrlBox);
  }

  const extraSourceInput = document.getElementById(ELEMENT_IDS.EXTRA_SOURCE_URL_INPUT);
  if (extraSourceInput) {
    extraSourceInput.addEventListener('paste', handlePasteInExtraSourceUrls);
    extraSourceInput.addEventListener('input', updateUrlCount);
  }
}

// Keyword input listener (shows/hides the save-default button)
function setupKeywordListeners() {
  document.getElementById("keywordInput")?.addEventListener("input", updateKeywordButtonVisibility);
}

// Submit button — routes to different handlers based on platform + toggle state
function setupFormListeners() {
  const submitBtn = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
  if (!submitBtn) return;

  submitBtn.onclick = async () => {
    const platform = getCurrentPlatform();

    // Sports and marketplace always use the single-item submit flow
    if (isSportsPlatform(platform) || isMarketplacePlatform(platform)) {
      await submitForm(getScreenshot());
      return;
    }

    // Social: either single-URL submit (toggled) or batch automation
    if (isSocialPlatform(platform)) {
      if (isToggled()) {
        await submitForm(getScreenshot());
      } else {
        await submitYoutubeForm(platform);
      }
    }
  };
}

// Wires the screenshot mode toggle (Each URL / Same profile) and the capture button.
function setupScreenshotModeListeners() {
  const radios = document.querySelectorAll('input[name="ssMode"]');
  const oneForAllSection = document.getElementById('oneForAllSection');
  const profileUrlDisplay = document.getElementById('profileUrlDisplay');
  const captureBtn = document.getElementById('captureProfileBtn');
  const previewImg = document.getElementById('profileScreenshotPreview');
  if (!radios.length || !oneForAllSection) return;

  const getActiveTabUrl = async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      return tab?.url || '';
    } catch (_) { return ''; }
  };

  // Updates the visual highlight on the segmented pill based on which radio is checked.
  const updatePill = () => {
    document.querySelectorAll('.ss-segment').forEach(seg => {
      const radio = seg.querySelector('input[name="ssMode"]');
      seg.classList.toggle('is-active', radio && radio.checked);
    });
  };

  const onModeChange = async () => {
    updatePill();
    const mode = getScreenshotMode();
    if (mode === 'one-for-all') {
      const url = await getActiveTabUrl();
      if (profileUrlDisplay) profileUrlDisplay.textContent = url || '—';
      oneForAllSection.style.display = 'block';
    } else {
      oneForAllSection.style.display = 'none';
      profileScreenshotDataUrl = null;
      if (previewImg) { previewImg.src = ''; previewImg.style.display = 'none'; }
    }
  };

  radios.forEach(r => r.addEventListener('change', onModeChange));

  if (captureBtn) {
    captureBtn.onclick = async () => {
      try {
        captureBtn.disabled = true;
        captureBtn.textContent = 'Capturing…';
        const dataUrl = await captureScreenshotWithRetry();
        // Stamp the profile URL and UTC timestamp directly onto the image.
        const profileUrl = (profileUrlDisplay?.textContent || '').trim();
        const overlayText = [
          profileUrl && profileUrl !== '—' ? `Profile URL: ${profileUrl}` : '',
          `Captured: ${getSystemTimeUTC()}`
        ].filter(Boolean).join('\n');
        profileScreenshotDataUrl = await addTextOverlay(dataUrl, overlayText);
        if (previewImg) {
          previewImg.src = profileScreenshotDataUrl;
          previewImg.style.display = 'block';
        }
        showSuccess('Profile screenshot captured — will be reused for all URLs.');
      } catch (err) {
        console.error('Profile screenshot failed:', err);
        showError('Failed to capture screenshot');
      } finally {
        captureBtn.disabled = false;
        captureBtn.textContent = 'Capture Screenshot';
      }
    };
  }
}
// ============================================================
// INITIALISATION
// Called once when the popup's DOM is ready.
// ============================================================

async function initializePopup() {
  console.log("[INIT] Starting popup...");

  try {
    // 1. Auth check — loads dropdowns, wires all event listeners, shows scan screen.
    //    Also calls checkAllSessionStates + updateSessionPanelVisibility internally.
    await checkLogin();

    // 2. One-time setup for things that need dropdown data to be loaded first
    await initializeDefaultValues();  // restore saved dropdown defaults + wire Mark/Delete buttons
    await setupKeywordDefault();      // restore saved keyword input value

    // 3. Wire up listeners that are independent of platform
    initializeDDLDomainExtraction();  // DDL domain extract button
    setupWordCounter('keywordInput', 50);
    setupWordCounter('noteInput', 50);
    setupWordCounter('seasonInput', 50);
    setupWordCounter('episodeInput', 50);

    console.log("[OK] Popup ready");
  } catch (error) {
    console.error("[ERROR] Popup init failed:", error);
    showError("Failed to initialize popup. Please refresh and try again.");
  }
}

// Start everything when the DOM is fully loaded
document.addEventListener('DOMContentLoaded', initializePopup);
