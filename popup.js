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
import { ELEMENT_IDS, PLATFORMS, userId, UI_MESSAGES, ERROR_MESSAGES } from './js/config.js';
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
  saveKeywordDefault,
  loadKeywordDefault,
  deleteKeywordDefault,
  getYoutubeUrls,
  openDB, addJob, jobExists, getAllJobs, deleteJob
} from './js/utils/storage.js';
import { validateFormData, setupWordCounterForInput as setupWordCounter, isValidUrlOrDomain } from './js/utils/validation.js';
import { exportFailedJobsToCSV } from './js/utils/csvExport.js';
import {
  loadDropdownData,
  initializeAllDropdowns,
  initializeDefaultValues,
  getSelectedValue,
  autoSelectWebsiteLanguage,
  refreshAllDropdownStyles,
  clearLanguageSelections,
  // Phase 2 extraction — language chip clearing now lives in dropdowns.js
  clearAllLanguageChips
} from './js/modules/dropdowns.js';
import { getSystemTimeUTC, captureScreenshotWithRetry, refreshScreenshot, clearScreenshot } from './js/modules/capture.js';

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
  hideParentElements, showParentElements,
  toggleGroupDisplay,
  // Phase 1 extractions — UI layout & DOM utilities
  displayUi,
  toggleMediaScanButton,
  updateUrlCounts,
  reorderDropdowns,
  adjustTextareaRows
} from './js/modules/dom.js';

// Phase 3 — toggle and form logic moved to dedicated modules
import { resetToggleToBatchMode, setupToggle, setupLiveVodListener } from './js/modules/toggle.js';
import { getFormData } from './js/modules/form.js';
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
 * Handle tab change notifications from background script
 */
async function handleTabChange(tabId, url) {
  console.log(`🔄 Side Panel: Tab changed to ${tabId} - ${url}`);

  try {
    // Check cached data first
    const cached = await getCachedLoginData();
    if (!cached.isCacheValid) {
      console.log('⚠️ Cache invalid, skipping tab change handling');
      return;
    }

    const userId = getUserId();
    if (!userId) {
      console.log('⚠️ No user logged in, skipping tab change handling');
      return;
    }

    console.log("✅ Using cached data");
    setUserId(cached.loginInfo.userId, 'handleTabChange:cached');

    // Detect platform from URL
    let detectedPlatform = indentifyCurrentPage(url) || PLATFORMS.VOD;
    if (!isSocialPlatform(detectedPlatform) && elements.liveVodToggle?.checked) {
      detectedPlatform = PLATFORMS.LIVE;
    }
    const currentPlatform = getCurrentPlatform();
    const detectedIsSocial = isSocialPlatform(detectedPlatform);
    const currentIsSocial = isSocialPlatform(currentPlatform);

    // Helpers definition
    const switchPlatformContext = async (platform) => {
      setCurrentPlatform(platform, 'handleTabChange:switchContext');
      clearScreenshot();
      clearAllLanguageChips();
      displayUi(platform, url);
    };


    const loadSocialJobsAndToggle = async (platform, shouldResetToggle = false) => {
      const urls = await getAllJobs(platform);
      console.log(`📋 Loaded ${urls.length} URLs for ${platform}`);
      populateSimpleUrlList(urls, platform);
      if (shouldResetToggle) {
        resetToggleToBatchMode({
          uploadAll: UI_MESSAGES.UPLOAD_ALL,
          submitAll: UI_MESSAGES.SUBMIT_ALL
        });
      }
      // Pass full callbacks so validateAndSave button works on tab switch
      await setupToggle(url, buildToggleCallbacks(), UI_MESSAGES);
    };

    const resetSportsViewForNewTab = () => {
      if (elements.currentInfringingUrlInput) {
        elements.currentInfringingUrlInput.value = url;
      }

      showElements(["getUrlsBtn"]);

      const srcLabel = document.querySelector('label[for="currentInfringingUrlInput"]');
      if (srcLabel) {
        srcLabel.innerHTML = 'Linking URL<span style="color: red;">*</span>';
      }

      hideElements(["sourceUrlContainer", "m3u8UrlContainer", "infringingUrlContainer"]);
      console.log(`✅ URL sections hidden, Get URLs button shown`);
    };

    const transitionType = determineTransitionType(detectedIsSocial, currentIsSocial, detectedPlatform, currentPlatform);
    console.log(`🧭 Tab transition: ${transitionType}`);

    // Strategy Pattern for handling state transitions
    const tabChangeStrategies = {
      SOCIAL_SPORTS_TYPE_SWITCH: async () => {
        console.log(`🔄 Platform TYPE changed: ${currentPlatform} → ${detectedPlatform}`);
        await switchPlatformContext(detectedPlatform);

        if (detectedIsSocial) {
          await loadSocialJobsAndToggle(detectedPlatform);
        } else {
          resetSportsViewForNewTab();
        }
      },

      SOCIAL_PLATFORM_SWITCH: async () => {
        console.log(`🔄 Social platform changed: ${currentPlatform} → ${detectedPlatform}`);
        await switchPlatformContext(detectedPlatform);
        await loadSocialJobsAndToggle(detectedPlatform, true);
      },

      SPORTS_TAB_SWITCH: () => {
        console.log(`🔄 Sports platform tab changed`);
        if (detectedPlatform !== currentPlatform) {
          setCurrentPlatform(detectedPlatform, 'handleTabChange:liveVodChange');
          toggleGroupDisplay('[data-dropdown="tvChannel"]', true, detectedPlatform === PLATFORMS.LIVE);
        }

        clearScreenshot();
        clearAllLanguageChips();
        resetSportsViewForNewTab();
      },

      SOCIAL_URL_REFRESH: async () => {
        console.log(`✅ Same platform, just updating URL`);
        if (elements.currentInfringingUrlInput) { elements.currentInfringingUrlInput.value = url; }

        if (detectedIsSocial) {
          clearScreenshot();
          clearAllLanguageChips();
          resetToggleToBatchMode({
            uploadAll: UI_MESSAGES.UPLOAD_ALL,
            submitAll: UI_MESSAGES.SUBMIT_ALL
          });
          // Always reload the list — automation may have deleted/updated jobs
          const urls = await getAllJobs(detectedPlatform);
          populateSimpleUrlList(urls, detectedPlatform);
        }
      }
    };

    const strategy = tabChangeStrategies[transitionType];
    if (strategy) {
      await strategy();
    }

    // Restore recording button if the recording is still active on another tab
    await checkRecordingState();

    refreshAllDropdownStyles();
    console.log('✅ Side panel UI refreshed for new tab');
  } catch (error) {
    console.error('❌ Error refreshing side panel:', error);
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
    // A URL was captured from the page — refresh the list immediately
    const platform = message.platform || getCurrentPlatform();
    getAllJobs(platform).then(urls => populateSimpleUrlList(urls, platform));
    sendResponse({ received: true });
  }
  return true;
});
console.log('✅ Side panel tab change listener registered');

// ============ REUSABLE UI HELPER FUNCTIONS ============

// resetToggleToBatchMode moved to js/modules/toggle.js — import it from there
// Call it as: resetToggleToBatchMode({ uploadAll: UI_MESSAGES.UPLOAD_ALL, submitAll: UI_MESSAGES.SUBMIT_ALL })

// clearAllLanguageChips moved to js/modules/dropdowns.js — import it from there

// displayUi moved to js/modules/dom.js — import it from there

// toggleMediaScanButton moved to js/modules/dom.js — import it from there

/**
 * Renders only pending URLs into the url-box, but counts all statuses.*/
async function populateSimpleUrlList(urls = [], platform = "youtube") {
  const box = elements.youtubeUrlList;
  box.innerHTML = "";
  document.getElementById('part1').style.display = "none"

  // ---- Build callbacks early so early returns can use them ----
  const urlCountCallbacks = {
    allJobs: urls,
    exportFailedJobsToCSV,
    deleteJob,
    getCurrentPlatform,
    showError,
    showSuccess
  };

  // ---- Handle empty case ----
  if (!urls.length) {
    box.innerHTML = `<p style="padding:8px;text-align:center;color:#777;">No URLs saved yet.</p>`;
    updateUrlCounts(0, 0, 0, 0, urlCountCallbacks);
    return;
  }

  // ---- Counters ----
  let total = urls.length;
  let pendingCount = 0;
  let checkedCount = 0;
  let failedCount = 0;

  // ---- Filter only pending ----
  const pendingUrls = urls.filter(item => item.status === "pending");

  // ---- Count all types ----
  urls.forEach(item => {
    if (item.status === "pending") pendingCount++;
    if (item.checked) checkedCount++;
    if (item.status === "failed") failedCount++;
  });

  // ---- If no pending URLs ----
  if (!pendingUrls.length) {
    box.innerHTML = `<p style="padding:8px;text-align:center;color:#777;">No pending URLs.</p>`;
    updateUrlCounts(total, pendingCount, checkedCount, failedCount, urlCountCallbacks);
    return;
  }

  const spacer = document.createElement("div");
  spacer.innerHTML = "<br>";
  spacer.style.minHeight = "10px";
  spacer.contentEditable = true;
  box.appendChild(spacer);

  // ---- Render pending URLs only ----
  pendingUrls.forEach(item => {
    const { url, status, checked } = item;

    const div = document.createElement("div");
    div.style.cssText = `
      display:flex;
      justify-content:space-between;
      align-items:center;
      padding:6px 8px;
      border-bottom:1px solid #eee;
      font-size:12px;
    `;

    // --- Clickable URL ---
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.title = url;
    link.rel = "noopener noreferrer";
    link.textContent = url.length > 60 ? url.slice(0, 60) + "..." : url;
    link.style.cssText = `
      color:#007bff;
      text-decoration:none;
      flex:1;
      word-break: break-all;
      cursor:pointer;
    `;
    link.addEventListener("click", (e) => {
      e.preventDefault();
      chrome.tabs.create({ url });
    });

    // --- Status area ---
    const statusContainer = document.createElement("div");
    statusContainer.style.display = "flex";
    statusContainer.style.alignItems = "center";
    statusContainer.style.gap = "4px";

    // “NEW” tag for pending or unchecked URLs
    if (status === "pending" && !checked) {
      const newTag = document.createElement("span");
      newTag.textContent = "New";
      newTag.style.cssText = `
        background: #007bff;
        color:white;
        padding:1px 4px;
        margin-right:5px;
        border-radius:3px;
        font-size:10px;
        font-weight:700;
        border: 1px solid #000;
      `;
      statusContainer.appendChild(newTag);
    }

    // --- Delete button ---
    const del = document.createElement("button");
    del.textContent = "X";
    del.style.cssText = `
      width: 17px;
      height: 17px;
      background-color:#000;
      border: none;
      color: #fff;
      font-size: 9px;
      font-weight:650;
      padding: 0px 4px;
      border-radius: 50px;
      cursor: default;
    `;
    del.onmouseover = () => (del.style.transform = "scale(1.2)");
    del.onmouseout = () => (del.style.transform = "scale(1)");

    del.onclick = async () => {
      if (!confirm("Delete this URL?")) return;
      try {
        await deleteJob(url, platform);
        const updated = await getAllJobs(platform);
        populateSimpleUrlList(updated, platform);
      } catch (err) {
        console.error("❌ Error deleting job:", err);
        alert("Failed to delete job. Check console for details.");
      }
    };

    div.append(link, statusContainer, del);
    box.appendChild(div);
  });

  box.addEventListener("contextmenu", (e) => {
    if (e.target === box || e.target === spacer) {
      box.focus();
    }
  });

  updateUrlCounts(total, pendingCount, checkedCount, failedCount, urlCountCallbacks);
  toggleMediaScanButton(total, checkedCount);
}

// updateUrlCounts moved to js/modules/dom.js — import it from there
// (pass a callbacks object with allJobs, exportFailedJobsToCSV, deleteJob, getCurrentPlatform, showError)


// setupToggle moved to js/modules/toggle.js — import it from there
// Call it as: setupToggle(activeUrl, toggleCallbacks, UI_MESSAGES)

// ============ LOGIN & AUTHENTICATION ============


/*** Check if user is logged in and load dropdown data */
async function checkLogin() {
  console.log("🔐 Checking login status...");

  // Check cached data first
  const cached = await getCachedLoginData();

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeUrl = activeTab?.url || '';

  // Detect platform from URL
  let detectedPlatform = indentifyCurrentPage(activeUrl) || PLATFORMS.VOD;

  if (cached.isCacheValid) {
    console.log("✅ Using cached data");
    setUserId(cached.loginInfo.userId, 'checkLogin:cached');

    // if (activeUrl.includes("youtube.com")) detectedPlatform = PLATFORMS.YOUTUBE;
    // else if (activeUrl.includes("instagram.com")) detectedPlatform = PLATFORMS.INSTAGRAM;
    // else if (activeUrl.includes("facebook.com")) detectedPlatform = PLATFORMS.FACEBOOK;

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
      console.log("else block------------++++++++++++++++++++------------------");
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
    console.log("🔄 Fetching fresh data...");
    const loginResult = await checkLoginStatus();
    console.log("loginResult---------------", loginResult);

    if (loginResult.success) {
      showSuccess("You Logged in successfully!", 5000);
      displayUi(detectedPlatform, activeUrl);
      // document.getElementById(ELEMENT_IDS.PART2).style.display = 'block'
      // document.getElementById(ELEMENT_IDS.PART1).style.display = 'block'
      console.log("✅ Login successful");
      setUserId(loginResult.userId, 'checkLogin:fresh');

      // Fetch dropdown data
      const dropdownResult = await fetchDropdownData();

      if (dropdownResult.success) {
        // const dropdownTime = dropdownResult.responseTime ? ` (${dropdownResult.responseTime.toFixed(0)}ms)` : '';
        console.log('✅ Dropdown data loaded${dropdownResult.data}', dropdownResult.data);
        // Cache the data
        await cacheLoginData(userId, dropdownResult.data);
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
      console.log("❌ Not logged in");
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

  // 🔍 Define platform regexes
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

  // ✅ Normalize and deduplicate based on platform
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

    showSuccess(`✅ Added ${uniqueNewUrls.length} new ${platform} URL(s).`, 3000);

  } catch (error) {
    console.error(`❌ Error processing ${platform} URLs:`, error);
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
    console.log("🔍 Getting URLs from page...");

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

      // 3️⃣ Ask BACKGROUND SCRIPT for media info
      const data = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: "getCurrentStream", tabUrl: tab.url, tabId: tab.id }, (response) => {
          resolve(response || {});
        });
      });

      // Extract the actual media information from the response object
      console.log("📦 Received from background:", data);

      const iframe = data.iframeSrc || null;
      const m3u8 = data.m3au8 || null;
      const ts = data.ts || null;
      const flv = data.flv || null;
      const language = data.language || "Unknown";

      // showing website language
      if (language && language !== "Unknown") {
        autoSelectWebsiteLanguage(language);
      }

      if (m3u8 || ts) {
        console.log("✅ Using HLS/iframe-based streaming");
        // Update form fields
        elements.currentSourceUrlInput.value = iframe ? iframe : "No iframe URLs found";
        adjustTextareaRows(elements.currentSourceUrlInput, 1, 3);

        elements.currentM3u8UrlInput.value = m3u8 || ts || "No HLS URLs found";
        // elements.currentM3u8UrlInput.value = data.lastAny || "No HLS URLs found";
        adjustTextareaRows(elements.currentM3u8UrlInput, 1, 3);

      } else if (flv) {
        console.log("✅ Using FLV stream");
        elements.currentSourceUrlInput.value = flv;
        elements.currentM3u8UrlInput.value = "No HLS URLs found";
      } else {
        console.log("❌ No media URLs found");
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
      console.error("❌ Failed to restore saved URLs:", error);
    }

  } catch (error) {
    console.error("❌ Error getting URLs:", error);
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
      console.log("🔄 DDL Index 1 cleared due to URL fetch error");
    }
  }

  // Show Record Stream button only if in LIVE mode
  const currentPlatform = getCurrentPlatform();
  if (currentPlatform === PLATFORMS.LIVE && elements.recordStreamContainer) {
    elements.recordStreamContainer.style.display = "flex";
    console.log("✅ Record Stream button shown (LIVE mode)");
  } else if (elements.recordStreamContainer) {
    elements.recordStreamContainer.style.display = "none";
    console.log("🔒 Record Stream button hidden (not LIVE mode)");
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
    console.log("🔄 DDL Index 1 synced with selected source URL:", sourceValue);
  }
  else {
    ddlInput1.value = "";
    console.log("🔄 DDL Index 1 cleared (both M3U8 and Source URL required)");
  }
}

/**
 * Format bytes to human readable size
 */
function fmt(bytes) {
  if (!bytes) return '0 B';
  const k = 1024, s = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return (bytes / Math.pow(k, i)).toFixed(1) + ' ' + s[i];
}

/**
 * Format duration
 */
function fmtDur(sec) {
  sec = Math.floor(sec || 0);
  const m = Math.floor(sec / 60), s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

// MSE Recorder State
let mseRecording = false;
let mseStatsTimer = null;
let mseAutoStopTimer = null;

function setInfo(text, cls = '') {
  const info = document.getElementById('info');
  if (info) {
    info.textContent = text;
    info.className = cls;
    if (cls === 'error') {
      info.style.color = '#dc3545';
    } else if (cls === 'recording') {
      info.style.color = '#e03030';
    } else if (cls === 'done') {
      info.style.color = '#28a745';
    } else {
      info.style.color = '#555';
    }
  }
}

async function pollStats() {
  try {
    const s = await chrome.runtime.sendMessage({ type: 'GET_STATS' });
    if (s && s.recording) {
      setInfo(`${fmtDur(s.duration)}  •  ${fmt(s.size)}`, 'recording');
    }
  } catch (_) { }
}


/**
 * Check recording state on popup open to restore UI
 */
async function checkRecordingState() {
  try {
    const s = await chrome.runtime.sendMessage({ type: 'GET_STATS' });
    if (s && s.recording) {
      // Reattach to active recording
      mseRecording = true;
      const btn = document.getElementById('recordBtn');
      if (btn) {
        btn.style.display = 'flex'; // Ensure it's visible even if platform evaluated to VOD
        btn.innerHTML = '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #ef4444; border-radius: 50%; display: inline-block;"></span><span class="rec-text">STOP</span>';
        btn.classList.add('recording');
        btn.disabled = false;

        // Resume polling
        if (!mseStatsTimer) {
          mseStatsTimer = setInterval(pollStats, 1000);
        }
      }
    }
  } catch (e) {
    console.log("Not recording or couldn't fetch stats", e);
  }
}

/**
 * Handle Record Stream button click
 * Toggles MSE Capture
 */
async function handleRecordStream() {
  const btn = document.getElementById('recordBtn');
  const durationInput = parseInt(document.getElementById('streamDurationInput')?.value) || 60; // default to 60s if no input

  async function startRecording() {
    btn.disabled = true;
    setInfo('Starting...', '');

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab || tab.url.startsWith('chrome')) {
        setInfo('No valid video tab', 'error'); btn.disabled = false; return;
      }

      await chrome.runtime.sendMessage({ type: 'SET_TARGET_TAB', tabId: tab.id });
      const r = await chrome.runtime.sendMessage({ type: 'START_CAPTURE' });

      if (r?.error) {
        setInfo(r.error, 'error'); btn.disabled = false; return;
      }

      // Switch button to recording state
      mseRecording = true;
      btn.innerHTML = '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #ef4444; border-radius: 50%; display: inline-block;"></span><span class="rec-text">STOP</span>';
      btn.classList.add('recording');
      btn.disabled = false;

      // Poll stats every second
      mseStatsTimer = setInterval(pollStats, 1000);

      // Auto-stop at requested duration
      mseAutoStopTimer = setTimeout(() => stopRecording(true), durationInput * 1000);

    } catch (e) {
      setInfo('Error: ' + e.message, 'error');
      btn.disabled = false;
    }
  }

  async function stopRecording(auto = false) {
    if (!mseRecording) return;

    clearInterval(mseStatsTimer);
    clearTimeout(mseAutoStopTimer);
    mseStatsTimer = mseAutoStopTimer = null;

    btn.disabled = true;
    btn.classList.remove('recording');
    btn.innerHTML = auto ? '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #888; border-radius: 50%; display: inline-block;"></span><span class="rec-text">Wait...</span>' : '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #888; border-radius: 50%; display: inline-block;"></span><span class="rec-text">Wait...</span>';
    setInfo(auto ? `Auto-stopped at ${durationInput}s — saving...` : 'Saving...', '');

    try {
      // STOP_CAPTURE now returns base64 string instead of triggering download
      const r = await chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' });
      if (r?.success) {
        setInfo(`✅ Recorded ${fmtDur(r.duration || 0)} • ${fmt(r.size)}`, 'done');
        // r.base64data, r.mimeType, r.filename contain the blob info
        // We will pass this to our submit flow later
        console.log('Capture finished, data ready for S3 upload:', r.filename, r.mimeType, 'size:', r.size);
        setCapturedVideo(r.base64data);
      } else {
        setInfo('❌ ' + (r?.error || 'Failed'), 'error');
      }
    } catch (e) {
      setInfo('Error: ' + e.message, 'error');
    }

    mseRecording = false;
    btn.innerHTML = '<span class="rec-dot" style="width: 10px; height: 10px; background-color: #ef4444; border-radius: 50%; display: inline-block;"></span><span class="rec-text">REC</span>';
    btn.disabled = false;
  }

  if (mseRecording) {
    await stopRecording(false);
  } else {
    await startRecording();
  }
}


// ============ FORM SUBMISSION ============

/**
 * Submit form data to backend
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

    // --------------------------------------------------------
    // NEW STEP: Upload video if it exists in the 'holding pen'
    // --------------------------------------------------------
    // const videoData = getCapturedVideo();
    // if (videoData) {
    //   setButtonState(submitButton, { text: "Uploading Video...", color: "orange", loading: true });

    //   try {
    //     // 1. Call your custom API endpoint to push the Base64 data to S3
    //     const s3Response = await uploadToS3(videoData); 

    //     // 2. The S3 URL is returned! Inject it into our form payload
    //     formData.videoUrl = s3Response.fileUrl; // <--- This adds it to the backend payload
    //   } catch (uploadError) {
    //      // handle failure...
    //      return; 
    //   }
    // }

    // Validate form data
    const validation = await validateFormData(formData, platform);
    console.log("validation---------------", validation);
    if (!validation.isValid) {
      // Use error handler for validation
      errorHandler.handleValidation(validation, submitButton);
      return;
    }
    console.log("formData---------------", formData);

    // Submit to backend
    const result = await submitDiscoveryData(formData, screenshotBase64, platform);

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

// getFormData moved to js/modules/form.js — import it from there
// Call it as: getFormData(platform, { userId, getSelectedSourceUrl })

// ============ DDL DOMAIN EXTRACTION FUNCTIONALITY ============

/**
 * Initialize DDL domain extraction functionality
 */
function initializeDDLDomainExtraction() {
  const ddlBtn = document.getElementById("ddlDomainBtn");
  const ddlInput1 = document.getElementById("ddlInput1");
  const infringingUrlInput = document.getElementById("currentInfringingUrlInput");

  if (!ddlBtn || !ddlInput1 || !infringingUrlInput) {
    console.warn("⚠️ DDL domain extraction elements not found");
    return;
  }

  console.log("🔧 Setting up DDL domain extraction...");

  /**
   * Extract domain from URL
   */
  function extractDomain(url) {
    try {
      url = url.trim();

      if (!url.startsWith('http://') && !url.startsWith('https://')) {
        url = 'https://' + url;
      }

      const urlObj = new URL(url);
      const domain = urlObj.protocol + '//' + urlObj.hostname;

      console.log(`🌐 Extracted domain: ${domain}`);
      return domain;
    } catch (error) {
      console.error("❌ Error extracting domain:", error);
      return "";
    }
  }

  /*** Check if we should show the domain extraction button */
  function updateDDLButtonVisibility() {
    const infringingUrl = infringingUrlInput.value.trim();
    const hasValidUrl = infringingUrl &&
      infringingUrl !== "Loading..." &&
      infringingUrl !== "Unable to fetch" &&
      infringingUrl !== "Error fetching URLs";

    if (hasValidUrl) {
      ddlBtn.style.display = "inline-block";
    } else {
      ddlBtn.style.display = "none";
    }
  }

  /**
   * Extract domain from infringing URL and populate DDL Index 1
   */
  function extractDomainToDDL() {
    const infringingUrl = infringingUrlInput.value.trim();

    if (!infringingUrl) {
      showError("No infringing URL available to extract domain from");
      return;
    }

    const domain = extractDomain(infringingUrl);

    if (domain) {
      ddlInput1.value = domain;
      console.log(`✅ Domain extracted: ${domain}`);
      showSuccess("Domain extracted successfully!");
    } else {
      showError("Could not extract domain from the infringing URL");
    }
  }

  // Event listeners
  ddlBtn.addEventListener("click", extractDomainToDDL);
  infringingUrlInput.addEventListener("input", updateDDLButtonVisibility);

  // Monitor when URL is programmatically updated
  const observer = new MutationObserver(() => {
    updateDDLButtonVisibility();
  });
  observer.observe(infringingUrlInput, {
    attributes: true,
    attributeFilter: ['value']
  });

  // Initial button visibility check
  updateDDLButtonVisibility();

}

// ============ MAIN INITIALIZATION ============

/**
 * Initialize the popup
 */
async function initializePopup() {
  console.log("🚀 Initializing popup...");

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

    // // Load saved URLs for current tab
    // await loadSavedUrls();

    // Check if MSE recording is active and restore button UI
    await checkRecordingState();

    console.log("✅ Popup initialized successfully");
  } catch (error) {
    console.error("❌ Popup initialization failed:", error);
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
    console.error("⚠️ Network error:", error);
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

      console.log(`✏️ ${label} entered edit mode`);
    } else {
      // Exit edit mode
      input.setAttribute("readonly", true);
      input.style.background = "#f9f9f9";
      input.style.borderColor = "#ccc";
      input.style.boxShadow = "none";
      button.textContent = "Edit";
      button.style.background = "#13356e";
      button.style.transform = "scale(1)";

      console.log(`✅ ${label} updated:`, input.value);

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

// setupLiveVodListener moved to js/modules/toggle.js — import it from there
// Call it as: setupLiveVodListener(displayUi)

/**
 * Setup Record Stream Button Listeners
 */
function setupRecordStreamListeners() {
  // Record Stream Button Click Handler
  const recordBtn = document.getElementById('recordBtn');
  if (recordBtn) {
    recordBtn.addEventListener('click', async () => {
      await handleRecordStream();
    });
  }

  // Duration Input Validation (if it exists)
  const streamDurationInput = document.getElementById('streamDurationInput');
  if (streamDurationInput) {
    streamDurationInput.addEventListener('input', (e) => {
      let value = parseInt(e.target.value);
      if (value < 10) e.target.value = 10;
      if (value > 60) e.target.value = 60;
    });
  }
}

// ============ KEYWORD DEFAULT FUNCTIONALITY ============

/**
 * Dynamically adjust textarea rows based on non-empty line count
 */
// adjustTextareaRows moved to js/modules/dom.js — import it from there


//  * Update keyword button visibility based on current default
async function updateKeywordButtonVisibility() {
  const keywordBtn = document.getElementById('keywordDefaultBtn');
  const keywordInput = document.getElementById('keywordInput');

  if (!keywordBtn || !keywordInput) {
    console.warn("Keyword default elements not found");
    return;
  }

  const keywordDefault = await loadKeywordDefault();

  if (keywordDefault) {
    // Keyword default exists - show delete button
    keywordBtn.textContent = "❌ Delete Default";
    keywordBtn.style.background = "#ac0011";
    keywordBtn.style.display = "inline-block";
    console.log("📋 Keyword default exists - showing delete button");
  } else {
    // No keyword default - show mark button if keyword has content
    const hasKeyword = keywordInput.value.trim().length > 0;
    keywordBtn.textContent = "✅ Mark Default";
    keywordBtn.style.background = "#17672a";
    keywordBtn.style.display = hasKeyword ? "inline-block" : "none";
    console.log(`📋 Keyword content: ${hasKeyword ? 'present' : 'empty'} - ${hasKeyword ? 'showing' : 'hiding'} mark button`);
  }
}


//  * Initialize keyword default functionality
async function setupKeywordDefault() {
  const keywordBtn = document.getElementById('keywordDefaultBtn');
  const keywordInput = document.getElementById('keywordInput');

  if (!keywordBtn || !keywordInput) {
    console.warn("Keyword default elements not found");
    return;
  }

  async function saveKeywordDefaultValue() {
    const keywordValue = keywordInput.value.trim();

    if (!keywordValue) {
      showError("Please enter a keyword before marking as default");
      return;
    }

    await saveKeywordDefault(keywordValue);
    showSuccess("Keyword default saved successfully!", 2000);
    await updateKeywordButtonVisibility();
  }

  async function loadKeywordDefaultValue() {
    const keywordDefault = await loadKeywordDefault();

    if (keywordDefault) {
      keywordInput.value = keywordDefault;
      console.log("✅ Loaded keyword default:", keywordDefault);

      // Trigger word count update
      const event = new Event('input');
      keywordInput.dispatchEvent(event);
    }
  }

  async function deleteKeywordDefaultValue() {
    keywordInput.value = "";
    keywordInput.focus();
    await deleteKeywordDefault();
    showSuccess("Keyword default deleted successfully!", 2000);
    await updateKeywordButtonVisibility();
  }

  // Button click handler
  keywordBtn.addEventListener("click", async () => {
    const keywordDefault = await loadKeywordDefault();

    if (keywordDefault) {
      await deleteKeywordDefaultValue();
    } else {
      await saveKeywordDefaultValue();
    }
  });

  // Load existing default
  await loadKeywordDefaultValue();

  // Initial button visibility update
  await updateKeywordButtonVisibility();
}

// ============ STARTUP ============

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', initializePopup);

// ============ UI REORDERING ============
// reorderDropdowns moved to js/modules/dom.js — import it from there


// ============ INITIALIZATION ============

// Setup event listeners
// setupLiveVodListener();
// setupRecordStreamListeners();


// ============ SIDE PANEL TAB LISTENERS ============

// // Listen for tab switching
// chrome.tabs.onActivated.addListener(async (activeInfo) => {
//   console.log("🔄 Tab switched - Refreshing Side Panel UI...");
//   // Re-run the main logic to detect platform and update UI
//   await checkLogin();
//   // Optionally clear or restore form state here if needed
// });


// // Listen for URL updates in the active tab (e.g. navigation)
// chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
//   if (changeInfo.status === 'complete' && tab.active) {
//     console.log("🔄 Tab updated - Refreshing Side Panel UI...");
//     await checkLogin();
//   }
// });
