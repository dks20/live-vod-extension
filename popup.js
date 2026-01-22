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
import { checkLoginStatus, fetchDropdownData, submitDiscoveryData, saveURLsToServer } from './api.js';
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
  saveEditedUrlsForCurrentTab,
  loadEditedUrlsForCurrentTab,
  clearEditedUrlsData,
  saveKeywordDefault,
  loadKeywordDefault,
  deleteKeywordDefault,
  getYoutubeUrls,
  openDB, addJob, jobExists, getAllJobs, deleteJob
} from './js/utils/storage.js';
import { validateFormData, setupWordCounterForInput as setupWordCounter } from './js/utils/validation.js';
import {
  loadDropdownData,
  initializeAllDropdowns,
  initializeDefaultValues,
  getSelectedValue,
  setCurrentPlatform,
  autoSelectWebsiteLanguage,
  refreshAllDropdownStyles
} from './js/modules/dropdowns.js';

// ============ GLOBAL VARIABLES ============

let currentPage = "vod"
let istoggled = false; // Toggle state for reporting one/all URLs
let userId = null;  // Current user ID from login
let capturedScreenshotBase64 = null; // Base64 encoded screenshot captured from content script
// const searchengineId = "3A3099FC-D46F-11ED-9B5B-00155DE3E4A5"; // Fixed search engine ID for this extensio

const elements = {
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
};


function displayUi(platform, currentUrl = "") {
  const hide = ids => ids.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = "none"; });
  const hideParent = ids => ids.forEach(id => { const el = document.getElementById(id); if (el?.parentElement) el.parentElement.style.display = "none"; });
  const show = ids => ids.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = "block"; });

  const toggleGroupDisplay = (selector, visible, required = null) => {
    const group = document.querySelector(selector);
    if (!group) return;

    const wrapper = group.closest(".input-group");
    if (wrapper) wrapper.style.display = visible ? "block" : "none";

    const input = group.querySelector("input");
    const asterisk = group.querySelector("label span");

    if (required !== null && input) {
      required ? input.setAttribute("required", "true") : input.removeAttribute("required");
      if (asterisk) asterisk.style.display = required ? "inline" : "none";
    }
  };

  // --------------------------------------------------
  // MAIN LOGIC FOR YOUTUBE / FACEBOOK / INSTAGRAM
  // --------------------------------------------------
  if (["youtube", "facebook", "instagram"].includes(platform)) {
    if (elements.liveVodContainer) elements.liveVodContainer.style.display = "none";

    // Hide initial UI sections
    hide(["screenshotSection", "sourceUrlContainer", "m3u8UrlContainer", "getUrlsBtn", "clearCurrentUrlBtn"]);
    hideParent(["noteInput", "battingAppInput", "ddlInput1", "ddlInput2", "ddlInput3"]);
    // Show main UI sections
    show(["part1", "part2", "youtube-section", "infringingUrlContainer"]);

    toggleGroupDisplay('[data-dropdown="websiteLanguage"]', false);
    toggleGroupDisplay('[data-dropdown="searchEngine"]', false);  // Hide search engine input
    toggleGroupDisplay('[data-dropdown="tvChannels"]', true, false);  // Show non mandatory TV Channels dropdown

    // Quality of Print dropdown
    const qualitySelector = '[data-dropdown="qualityOfPrint"]';

    if (platform === "facebook") {
      toggleGroupDisplay('[data-dropdown="subtitleLanguage"]', true);
      toggleGroupDisplay(qualitySelector, true, true);
    } else if (platform === "instagram") {
      toggleGroupDisplay(qualitySelector, true, false);
      toggleGroupDisplay('[data-dropdown="subtitleLanguage"]', true);
      toggleGroupDisplay('[data-dropdown="tvChannels"]', false);
    }
    // TV Channel dropdown logic
    else if (platform === "youtube") {
      toggleGroupDisplay('[data-dropdown="subtitleLanguage"]', false);
    }

    // Fill current URL
    if (elements.currentInfringingUrlInput) {
      elements.currentInfringingUrlInput.value = currentUrl || "Not Found";
    }

    // Update Submit button
    const submitBtn = document.getElementById("sendToMediaScan");
    if (submitBtn) submitBtn.textContent = "Send all to Mediascan";

    // Update label text
    const srcLabel = document.querySelector('label[for="currentInfringingUrlInput"]');
    if (srcLabel) {
      srcLabel.innerHTML = 'Source URL<span style="color: red;">*</span>';
    }

  } else {           // DEFAULT STATE FOR OTHER PLATFORMS 
    // Show live vod toggle for other platforms
    if (elements.liveVodContainer) elements.liveVodContainer.style.display = "flex";

    toggleGroupDisplay('[data-dropdown="qualityOfPrint"]', true, false);
    toggleGroupDisplay('[data-dropdown="tvChannels"]', true, platform === "live" ? true : false);
    show(["part1", "part2"]);
  }

  // Reorder dropdowns based on mandatory status
  reorderDropdowns();
}


function toggleMediaScanButton(total, checked) {
  const submitButton = document.getElementById('sendToMediaScan');
  if (!submitButton) return;

  // When all URLs are checked, show the button
  if (total > 0 && total === checked) {
    submitButton.style.display = 'block';

    // document.getElementById('part2').style.display = "none"

  } else {
    submitButton.style.display = 'none';

  }

  // (Optional) reset its text every time it appears
  submitButton.textContent = 'Start Screenshot Capturing';
}


function exportFailedJobsToCSV(failedJobs) {
  if (!failedJobs || failedJobs.length === 0) {
    showError("No failed URLs to export.", 2500);
    return;
  }

  // Define CSV headers
  const headers = ["URL", "Error", "Client", "Asset"];

  // Convert to CSV rows
  const rows = failedJobs.map(job => [
    `"${job.url || ""}"`,
    `"${job.error || ""}"`,
    `"${job.client || ""}"`,
    `"${job.asset || ""}"`
  ].join(","));

  // Combine header + rows
  const csvContent = [headers.join(","), ...rows].join("\n");

  // Create a blob for download
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);

  // Create and trigger a download link
  const link = document.createElement("a");
  link.href = url;
  link.download = `failed_urls_${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.csv`;
  document.body.appendChild(link);
  link.click();

  // Clean up
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  showSuccess(`Exported ${failedJobs.length} failed URL(s) to CSV.`, 2500);
}

/**
 * Renders only pending URLs into the url-box, but counts all statuses.*/
async function populateSimpleUrlList(urls = [], platform = "youtube") {
  const box = elements.youtubeUrlList;
  box.innerHTML = "";
  document.getElementById('part1').style.display = "none"

  // ---- Handle empty case ----
  if (!urls.length) {
    box.innerHTML = `<p style="padding:8px;text-align:center;color:#777;">No URLs saved yet.</p>`;
    updateUrlCounts(0, 0, 0, 0);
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
    updateUrlCounts(total, pendingCount, checkedCount, failedCount);
    return;
  }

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
    link.textContent = url.length > 50 ? url.slice(0, 50) + "..." : url;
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

    // --- Status button ---
    // const statusBtn = document.createElement("button");
    // statusBtn.textContent = "P";
    // statusBtn.className = "status-btn";
    // statusBtn.dataset.url = url;
    // statusBtn.style.cssText = `
    //   min-width: 20px;
    //   background-color: #ffde21;
    //   border: none;
    //   color: #333;
    //   font-size: 12px;
    //   font-weight: 800;
    //   padding: 2px 3px;
    //   border-radius: 50px;
    //   cursor: default;
    //   margin-right: 10px;
    // `;
    // statusContainer.appendChild(statusBtn);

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

  // ---- Update counts ----
  updateUrlCounts(total, pendingCount, checkedCount, failedCount);
  toggleMediaScanButton(total, checkedCount)
}

function updateUrlCounts(total, pending, checked, failed) {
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
    elements.youtubeUrlList.parentNode.insertBefore(counterBox, elements.youtubeUrlList);
  }

  counterBox.innerHTML = `
    Total: ${total} |
    Checked: <span style="color:#28a745;">${checked}</span> |
    Pending: <span style="color:#ffc107;">${pending}</span> |
    Failed: ${failed > 0
      ? `<span id="failedCount" style="color:#c30010; cursor:pointer; text-decoration:underline;">${failed}</span>`
      : `<span style="color:#c30010;">${failed}</span>`
    }
  `;

  // ✅ Attach click listener (only if failed > 0)
  if (failed > 0) {
    const failedEl = document.getElementById("failedCount");
    if (failedEl) {
      failedEl.addEventListener("click", async () => {
        try {
          const platform = currentPage || "youtube";
          const allJobs = await getAllJobs(platform);
          const failedJobs = allJobs.filter(job => job.status === "failed");

          if (!failedJobs.length) {
            showError("No failed URLs found.", 2000);
            return;
          }

          exportFailedJobsToCSV(failedJobs); // 🔥 the helper we built earlier
          failedJobs.forEach(async (job) => {
            console.log("failed job url------------------", job.url);
            await deleteJob(job.url, platform);
          });
          updateUrlCounts(total, pending, checked, 0);
        } catch (err) {
          console.error("Error fetching failed jobs:", err);
          showError("Couldn't load failed URLs.", 2000);
        }
      });
    }
  }
}

// ============ TOGGLE HANDLER ============
async function setupToggle(activeUrl) {
  const { toggle, toggleLabel, youtubeUrlList, screenshotSection } = elements;
  const checkAvailabilityBtn = document.getElementById('checkAvailabilityBtn');

  // Status check button for urls wheather they are already present in db or not 
  checkAvailabilityBtn.onclick = async () => {

    // First Check client and assset selected or not
    // Get form data
    var formData = getFormData(currentPage);

    // Validate form data
    const validation = await validateFormData(formData, currentPage);
    console.log("validation---------------", validation, formData);
    if (!validation.isValid) {
      // Handle missing fields
      if (validation.missingFields.length > 0) {
        const firstMissing = validation.missingFields[0];
        showError(`Please fill the field: ${firstMissing}`);
        setButtonState(checkAvailabilityBtn, { text: "Field Missing", color: "red", shake: true, resetAfter: 1500 });
        return;
      }

      // Handle invalid fields
      if (validation.invalidFields.length > 0) {
        const firstInvalid = validation.invalidFields[0];
        showError(firstInvalid.message);
        setButtonState(checkAvailabilityBtn, { text: firstInvalid.field === 'sourceUrl' ? "Invalid Source URL" : "Invalid URL Format", color: "red", shake: true, resetAfter: 1500 });
        return;
      }
    }
    setButtonState(checkAvailabilityBtn, { text: "checking...", color: "gray", loading: true });
    // Get all source urls
    const allurls = await getAllJobs(currentPage);
    console.log("check ", allurls);

    // Filter status and get urls only
    const sourceUrls = []
    allurls.forEach((value, index) => {
      if (!value.checked) {
        sourceUrls.push(value.url)
      }
    })

    formData = { ...formData, urls: sourceUrls };
    console.log("formData with urls", formData);

    const response = await saveURLsToServer(formData, currentPage)
    console.log("check status clicked", response);

    if (!response.success) {
      console.error("❌ Upload failed:", response.message);
      setButtonState(checkAvailabilityBtn, { text: "Failed!", color: "red", resetAfter: 2500 });
      showErrorMessage(response.message);
      return;
    }
    // ✅ Refresh list after insertion
    const updatedJobs = await getAllJobs(currentPage);
    console.log("updatedJobs---------------------------------------", updatedJobs);
    populateSimpleUrlList(updatedJobs, currentPage);

    console.log("✅ Upload success:", response.data);
    setButtonState(checkAvailabilityBtn, { text: "Done!", color: "green", resetAfter: 2500 });
    showSuccess("All URLs checked successfully!");

    // if (response.errorMessage){
    //   setButtonState(checkStatusBtn, { 
    //   text: "Failed!", 
    //   color: "red", 
    //   resetAfter: 2000 
    // });
    //   showErrorMessage(response.errorMessage); 
    // }else{
    //   console.log("else respose" , response );        
    // }
  }

  toggle.addEventListener("change", async () => {
    const isSingle = toggle.checked;
    toggleLabel.textContent = isSingle ? "Upload one" : "Upload all";

    // Toggle display of sections
    youtubeUrlList.style.display = isSingle ? "none" : "block";
    screenshotSection.style.display = isSingle ? "block" : "none";

    /// Keep toggle position fixed — use visibility instead of display
    checkAvailabilityBtn.style.visibility = isSingle ? "hidden" : "visible";

    if (isSingle) {
      istoggled = true;
      document.getElementById('part1').style.display = "block"
      const submitButton = document.getElementById('sendToMediaScan');
      if (submitButton) submitButton.textContent = 'Send to Mediascan';
      submitButton.style.display = 'block';
      await refreshScreenshot();
    } else {
      istoggled = false;
      displayUi(currentPage, activeUrl);
      const urls = await getAllJobs(currentPage);
      // document.getElementById('part1').style.display = "none"
      console.log(`here are the ${currentPage} urls.....`, urls);
      populateSimpleUrlList(urls, currentPage);

      // Re-set platform when toggling (though logic might not change unless toggle switches context)
      // setCurrentPlatform(currentPage); 
    }
  });
}

// ============ LOGIN & AUTHENTICATION ============


/*** Check if user is logged in and load dropdown data */
async function checkLogin() {
  console.log("🔐 Checking login status...");

  // Check cached data first
  const cached = await getCachedLoginData();

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeUrl = activeTab?.url || '';

  if (cached.isCacheValid) {
    console.log("✅ Using cached data");
    userId = cached.loginInfo.userId;
    if (activeUrl.includes("youtube.com") || activeUrl.includes("instagram.com") || (activeUrl.includes("facebook.com"))) {
      if (activeUrl.includes("youtube.com")) currentPage = "youtube";
      if (activeUrl.includes("instagram.com")) currentPage = "instagram";
      if (activeUrl.includes("facebook.com")) currentPage = "facebook";

      displayUi(currentPage, activeUrl);
      const urls = await getAllJobs(currentPage);
      console.log(`here are the ${currentPage} urls`, urls);
      populateSimpleUrlList(urls, currentPage);
      await setupToggle(activeUrl);
      // document.getElementById('reportYoutube').style.display = 'inline-block';
    }
    // else if (activeUrl.includes("facebook.com")) {
    //   currentPage = "facebook";
    //   displayUi('facebook', activeUrl);
    //   await refreshScreenshot();
    // }
    else {
      displayUi('defaullt', activeUrl);
    }

    // Set current platform for dropdown logic
    setCurrentPlatform(currentPage);

    // Initialize dropdowns
    initializeAllDropdowns();

    //Setup event listeners
    setupEventListeners();

    // Load cached dropdown data
    loadDropdownData(cached.dropdownData);
    return;
  }

  // Show loading indicator immediately
  showSuccess("Checking login status...", 0); // 0 = don't auto-hide

  try {
    // Fetch fresh data with timeout
    console.log("🔄 Fetching fresh data...");
    const loginResult = await checkLoginStatus();
    console.log("loginResult---------------", loginResult);

    if (loginResult.success) {
      showSuccess("You Logged in successfully!", 5000);
      document.getElementById('part2').style.display = 'block'
      document.getElementById('part1').style.display = 'block'
      console.log("✅ Login successful");
      userId = loginResult.userId;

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
      userId = null;

      hideLoadingMessage()
      showError("❌ Please login to Mediascan first!");
      // }
    }
  } catch (error) {
    console.error("❌ Login check failed:", error);
    showError("❌ Unable to connect to Mediascan. Please check your internet connection.");
  }
}

// =========================== PASTE URLS FUNCTIONALITIES ============================

async function handlePasteInUrlBox(event) {
  event.preventDefault();

  const text = (event.clipboardData || window.clipboardData)?.getData("text")?.trim();
  if (!text) return;

  const platform = currentPage?.toLowerCase() || "youtube";

  // 🔍 Define platform regexes
  const regexMap = {
    youtube: /(?:https?:\/\/)?(?:www\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/g,

    instagram: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?:[^\/]+\/)?(?:p|reel)\/([A-Za-z0-9_-]+)/g,

    facebook: /https?:\/\/(?:www\.)?facebook\.com\/(?:[^\/?#]+\/)?(?:reel|videos)\/(\d+)\/?/g,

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
          let base = `https://www.youtube.com/watch?v=${m[1]}`;
          return base.endsWith("/") ? base : base + "/";   // ✅ ADD SLASH HERE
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

// ============ SCREENSHOT FUNCTIONALITY ============

/**
 * Get current system time in UTC
 */
function getSystemTimeUTC() {
  return new Date().toUTCString() + " (UTC)";
}

/**
 * Capture screenshot with retry logic
 */
async function captureScreenshotWithRetry(maxRetries = 5, delayMs = 1000) {
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const screenshot = await chrome.tabs.captureVisibleTab();
      return screenshot;
    } catch (error) {
      console.error(`Screenshot attempt ${attempt} failed:`, error);
      if (attempt >= maxRetries) {
        throw new Error("Failed to capture screenshot after multiple attempts");
      }
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }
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

    // Check for saved edited URLs first
    const savedUrls = await loadEditedUrlsForCurrentTab();
    try {
      if (savedUrls) {
        const clearCurrentUrlBtn = document.getElementById('clearCurrentUrlBtn');
        if (clearCurrentUrlBtn) clearCurrentUrlBtn.style.display = "inline-block";

        // Restore saved values
        if (elements.currentSourceUrlInput) {
          elements.currentSourceUrlInput.value = savedUrls.sourceUrl && savedUrls.sourceUrl.length > 0 ? savedUrls.sourceUrl : "No iframe URLs found";
          adjustTextareaRows(elements.currentSourceUrlInput, 1, 3);
        }

        //showing m3u8 url
        if (elements.currentM3u8UrlInput) {
          elements.currentM3u8UrlInput.value = savedUrls.m3u8Url && savedUrls.m3u8Url.length > 0 ? savedUrls.m3u8Url : "No HLS URLs found";
        }

        // showing website language
        if (savedUrls.language && savedUrls.language !== "Unknown") {
          autoSelectWebsiteLanguage(savedUrls.language);
        }

        showSuccess("🔄 Restored your edited URLs!");

        // Capture screenshot
        await refreshScreenshot();

        return;
      }

      // 3️⃣ Ask BACKGROUND SCRIPT for media info
      const data = await new Promise((resolve) => {
        chrome.runtime.sendMessage({ action: "getCurrentStream", tabUrl: tab.url, tabId: tab.id }, (response) => {
          resolve(response || {});
        });
      });

      // Extract the actual media information from the response object
      console.log("📦 Received from background:", data);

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
 * Refresh screenshot
 */
export async function refreshScreenshot() {
  try {
    const screenshotData = await captureScreenshotWithRetry();
    const timestamp = getSystemTimeUTC();
    let overlayText = "";

    // Defensive: if screenshot failed
    if (!screenshotData) {
      console.warn("⚠️ No screenshot data captured.");
      showErrorMessage("Failed to capture screenshot");
      return;
    }

    // Decide overlay text based on currentPage
    if (currentPage === "vod" || currentPage === "live") {
      // Single URL inputs now
      const sourceUrlInput = document.getElementById("currentSourceUrlInput");
      const sourceUrlValue = sourceUrlInput ? sourceUrlInput.value : "";
      const currentUrl = document.getElementById("currentInfringingUrlInput").value || "";

      // Fetch IP from service worker
      const ip = await new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { type: "RESOLVE_IP", url: currentUrl },
          (response) => resolve(response?.ip || "N/A")
        );
      });

      overlayText = [
        `Current URL: ${currentUrl}`,
        `IP Address: ${ip}`,
        `Source URL: ${sourceUrlValue}`,
        `M3U8 URL: ${document.getElementById("currentM3u8UrlInput").value || ""}`,
        `Captured: ${timestamp}`
      ].filter(Boolean).join("\n");

    } else if (currentPage === "youtube" || currentPage === "facebook" || currentPage === "instagram") {
      overlayText = [
        `Source Url: ${document.getElementById("currentInfringingUrlInput").value || ""}`,
        `Captured: ${timestamp}`
      ].filter(Boolean).join("\n");
    } else {
      // Fallback (no currentPage set)
      overlayText = `Captured: ${timestamp}`;
    }

    // Add text overlay to screenshot
    capturedScreenshotBase64 = await addTextOverlay(screenshotData, overlayText);

    // Update preview
    const img = document.getElementById("screenshotPreview");
    if (img) {
      img.src = capturedScreenshotBase64;
      img.style.display = "block";
    }

    console.log("📸 Screenshot refreshed");
    showSuccess("Screenshot refreshed successfully!");
  } catch (error) {
    console.error("⚠️ Screenshot failed:", error);
    showErrorMessage("Failed to refresh screenshot");
  }
}


// ============ FORM SUBMISSION ============

/**
 * Submit form data to backend
 */
async function submitForm(capturedScreenshotBase64) {
  const submitButton = document.getElementById('sendToMediaScan');

  if (!submitButton) {
    console.error("Submit button not found");
    return;
  }

  try {
    // Set loading state
    setButtonState(submitButton, { text: "Submitting...", color: "gray", loading: true });
    console.log("capturedScreenshotBase64---------------");
    // Get form data
    const formData = getFormData(currentPage);

    // Validate form data
    const validation = await validateFormData(formData, currentPage);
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
    console.log("formData---------------", formData);

    // Submit to backend
    const result = await submitDiscoveryData(formData, capturedScreenshotBase64, currentPage);

    if (result.success) {
      showSuccess("Data saved successfully!");
      setButtonState(submitButton, {
        text: "Success!",
        color: "green",
        resetAfter: 2000
      });
      setTimeout(() => {
        window.close();
      }, 2500);
    } else {
      showError(result.error || "Error saving data", result.errorMessages);
      setButtonState(submitButton, {
        text: "Submission Failed",
        color: "red",
        resetAfter: 1500
      });
    }
  } catch (error) {
    console.error("⚠️ Network error:", error);
    showError("Network error. Please try again.");
    setButtonState(submitButton, {
      text: "Network Error",
      color: "red",
      resetAfter: 1500
    });
  }
}

/**
* Get form data from all inputs
*/
function getFormData(platform = "vod") {

  const formData = {
    userId: userId,
    clientId: getSelectedValue('client'),
    assetId: getSelectedValue('asset'),
    countryId: getSelectedValue('country'),
    infringementId: getSelectedValue('infringement'),
    audioLanguageId: getSelectedValue('audioLanguage'),
    clientShare: getSelectedValue('clientShare'),
    keyword: document.getElementById('keywordInput')?.value || '',
    season: document.getElementById('seasonInput')?.value || '',
    episode: document.getElementById('episodeInput')?.value || '',


    // reportone: true || false,
    // screenshot: capturedScreenshotBase64 || '',
  };
  console.log("formData---------------", getSelectedValue('audioLanguage'));
  // If YouTube or Facebook → return only the base data
  if (platform === "youtube") {
    if (istoggled) {
      return {
        ...formData,
        tvChannelId: getSelectedValue('tvChannels'),
        // subtitleLanguageId: getSelectedValue('subtitleLanguage'),
        urls: [document.getElementById('currentInfringingUrlInput')?.value || ''],
        singleSend: true
      };
    } else if (!istoggled) {
      return {
        ...formData,
        tvChannelId: getSelectedValue('tvChannels'),
        // subtitleLanguageId: getSelectedValue('subtitleLanguage'),
        singleSend: false
      };
    }
  }
  if (platform === "instagram") {
    if (istoggled) {
      return {
        ...formData,
        qualityOfPrintId: getSelectedValue('qualityOfPrint'),
        subtitleLanguageId: getSelectedValue('subtitleLanguage'),
        urls: [document.getElementById('currentInfringingUrlInput')?.value || ''],
        singleSend: true
      };
    } else if (!istoggled) {
      return {
        ...formData,
        qualityOfPrintId: getSelectedValue('qualityOfPrint'),
        subtitleLanguageId: getSelectedValue('subtitleLanguage'),
        singleSend: false
      };
    }
  }
  if (platform === "facebook") {
    if (istoggled) {
      return {
        ...formData,
        qualityOfPrintId: getSelectedValue('qualityOfPrint'),
        subtitleLanguageId: getSelectedValue('subtitleLanguage'),
        urls: [document.getElementById('currentInfringingUrlInput')?.value || ''],
        singleSend: true
      };
    } else if (!istoggled) {
      return {
        ...formData,
        subtitleLanguageId: getSelectedValue('subtitleLanguage'),
        qualityOfPrintId: getSelectedValue('qualityOfPrint'),
        singleSend: false
      };
    }
  }
  // Otherwise (default or others) → add extra fields
  if (platform === "vod" || platform === "live") {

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

    return {
      ...formData, // spread base fields
      tvChannelId: getSelectedValue('tvChannels'),
      websiteLanguageId: getSelectedValue('websiteLanguage'),
      qualityOfPrintId: getSelectedValue('qualityOfPrint'),
      searchEngineId: getSelectedValue('searchEngine'),
      infringingUrl: document.getElementById('currentInfringingUrlInput')?.value || '',
      sourceUrl: isSourceValid ? sourceValue : isM3u8Valid ? m3u8Value : "",
      note: document.getElementById('noteInput')?.value || '',
      ddlIndex1: document.getElementById('ddlInput1')?.value || '',
      ddlIndex2: document.getElementById('ddlInput2')?.value || '',
      ddlIndex3: document.getElementById('ddlInput3')?.value || '',
      m3u8Url: document.getElementById('currentM3u8UrlInput')?.value || '',
    };
  }
}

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
  setupLiveVodListener();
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

  // Clear current URL button
  const clearBtn = document.getElementById('clearCurrentUrlBtn');
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      try {
        await clearEditedUrlsData();
        clearBtn.style.display = "none";
        showSuccess("Cleared current URL data successfully!");
        console.log("✅ Successfully cleared edited URLs data");
      } catch (error) {
        console.error("❌ Failed to clear edited URLs data:", error);
        showError("Failed to clear edited URLs data. Please try again.");
      }
    });
  }
  // Add listener for pasting into the URL box
  if (elements.youtubeUrlList) {
    elements.youtubeUrlList.addEventListener('paste', handlePasteInUrlBox);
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
  // Submit button
  const submitBtn = document.getElementById('sendToMediaScan');
  if (submitBtn && (currentPage === "vod" || currentPage === "live")) {
    submitBtn.addEventListener('click', () => submitForm(capturedScreenshotBase64));
  }
  else if (submitBtn && (currentPage === "youtube" || currentPage === "facebook" || currentPage === "instagram")) {
    console.log("@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@ youtube submit button found");
    submitBtn.addEventListener('click', async () => {
      if (istoggled) {
        console.log(" youtube toggled submit button clicked");
        submitForm(capturedScreenshotBase64);
      } else {
        console.log("youtube untoggled submit button clicked");
        await submityoutubeForm(currentPage);
      }
    });
  }
}

async function submityoutubeForm(platform) {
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
    const formData = getFormData(platform);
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
    chrome.runtime.sendMessage({ action: "openAndCapture", platform: platform, originalTabId: currentTabId });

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
      // Auto-save edited source url and m3u8 url when user exits edit mode
      if (input === elements.currentSourceUrlInput ||
        input === elements.currentM3u8UrlInput) {

        // Get the current source URL value (from whichever input is visible)
        const currentSourceUrlValue = getSelectedSourceUrl() || "No source url found";

        console.log("Blur event triggered------------", currentSourceUrlValue, getSelectedSourceUrl(),
          elements.currentM3u8UrlInput.value,
          elements.websiteLanguage.value);
        saveEditedUrlsForCurrentTab(
          currentSourceUrlValue,
          elements.currentM3u8UrlInput.value,
          elements.websiteLanguage.value
        );
        adjustTextareaRows(input, 1, 3);
      }
    }
  });
}

/**
 * Setup Live/VOD Toggle Listener
 */
function setupLiveVodListener() {
  const { liveVodToggle, liveVodLabel } = elements;
  if (!liveVodToggle || !liveVodLabel) return;

  liveVodToggle.addEventListener('change', () => {
    if (liveVodToggle.checked) {
      liveVodLabel.textContent = "LIVE";
      liveVodLabel.style.color = "#ff0000"; // Optional: make text red too
      currentPage = "live"
      setCurrentPlatform("live");
      displayUi("live", "")
    } else {
      liveVodLabel.textContent = "VOD";
      liveVodLabel.style.color = "#333";
      currentPage = "vod"
      setCurrentPlatform("vod");
      displayUi("vod", "")
    }
    refreshAllDropdownStyles();
  });
}

// ============ KEYWORD DEFAULT FUNCTIONALITY ============

/**
 * Dynamically adjust textarea rows based on non-empty line count
 */
function adjustTextareaRows(textarea, minRows = 1, maxRows = 3) {
  if (!textarea) return;
  const nonEmptyLines = (textarea.value || '').split("\n").filter(l => l.trim().length > 0).length;
  const rows = Math.min(maxRows, Math.max(minRows, nonEmptyLines || 1));
  textarea.rows = rows;
}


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

/**
 * Reorder dropdowns: Mandatory -> Main Grid, Optional -> Non-Mandatory Section
 */
function reorderDropdowns() {
  const mainGrid = document.getElementById('dropdown-grid');
  const nonMandatoryGrid = document.getElementById('non-mandatory-grid');
  const nonMandatorySection = document.getElementById('non-mandatory-section');

  if (!mainGrid || !nonMandatoryGrid || !nonMandatorySection) return;

  // Get all dropdown containers
  const dropdownContainers = document.querySelectorAll('.dropdown-container');

  dropdownContainers.forEach(container => {
    // Find the parent input-group (the element to move)
    const inputGroup = container.closest('.input-group');
    if (!inputGroup) return;

    // Check if the input is required
    const input = container.querySelector('input');
    const isRequired = input && input.hasAttribute('required');

    // Move to appropriate container
    if (isRequired) {
      if (inputGroup.parentElement !== mainGrid) {
        mainGrid.appendChild(inputGroup);
      }
    } else {
      if (inputGroup.parentElement !== nonMandatoryGrid) {
        nonMandatoryGrid.appendChild(inputGroup);
      }
    }
  });

  // Toggle visibility of Non-Mandatory Section based on visible children
  let visibleCount = 0;
  Array.from(nonMandatoryGrid.children).forEach(child => {
    if (child.style.display !== 'none') visibleCount++;
  });

  nonMandatorySection.style.display = visibleCount > 0 ? 'block' : 'none';
}
