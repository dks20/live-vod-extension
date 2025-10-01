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
import { checkLoginStatus, fetchDropdownData, submitDiscoveryData } from './api.js';
import { 
  displayErrorMessage as showError, 
  displaySuccessMessage as showSuccess, 
  displayLoadingErrorMessage as showErrorMessage, 
  setButtonState,
  hideErrorContainer 
} from './js/utils/ui.js';
import { 
  getCachedLoginData, 
  cacheLoginData, 
  saveEditedUrlsForCurrentTab, 
  loadEditedUrlsForCurrentTab,
  clearEditedUrlsData,
  convertBase64ToBlob,
  saveKeywordDefault,
  loadKeywordDefault,
  deleteKeywordDefault
} from './js/utils/storage.js';
import { validateFormData, setupWordCounterForInput as setupWordCounter, countWordsInText } from './js/utils/validation.js';
import { 
  loadDropdownData, 
  initializeAllDropdowns, 
  initializeDefaultValues, 
  getSelectedValue,
  getAllSelectedValues 
} from './js/modules/dropdowns.js';

// ============ GLOBAL VARIABLES ============
// Current user ID from login
let userId = null;

// Base64 encoded screenshot captured from content script
let capturedScreenshotBase64 = null;

// Fixed search engine ID for this extension
const searchengineId = "3A3099FC-D46F-11ED-9B5B-00155DE3E4A5";

// Dropdown state management (managed by dropdowns.js module)
const dropdownStates = {};

// Store selected dropdown values (IDs) for form submission
const selectedValues = {
  client: null,        // Selected client ID
  asset: null,         // Selected asset ID
  Tv_Channels: null,   // Selected TV channel ID
  country: null,
  language: null,
  infringement: null,
  clientShare: null
};

const elements = {
  getUrlsBtn: document.getElementById("getUrlsBtn"),
  infringingUrlContainer: document.getElementById("infringingUrlContainer"),
  sourceUrlContainer: document.getElementById("sourceUrlContainer"),
  currentSourceUrlInput: document.getElementById("currentSourceUrlInput"),
  currentSourceUrlInputSingle: document.getElementById("currentSourceUrlInputSingle"),
  editSourceUrlBtn: document.getElementById("editSourceUrlBtn"),
  m3u8UrlContainer: document.getElementById("m3u8UrlContainer"),
  currentInfringingUrlInput: document.getElementById("currentInfringingUrlInput"),
  currentM3u8UrlInput: document.getElementById("currentM3u8UrlInput"),
  editM3u8UrlBtn: document.getElementById("editM3u8UrlBtn"),
  sendToMediaScan: document.getElementById("sendToMediaScan"),
  websiteLanguage: document.getElementById("websiteLanguage"),
  clearCurrentUrlBtn: document.getElementById("clearCurrentUrlBtn"),

};

// ============ LOGIN & AUTHENTICATION ============

/**
 * Check if user is logged in and load dropdown data
 */
async function checkLogin() {
  console.log("🔐 Checking login status...");

  // Check cached data first
  const cached = await getCachedLoginData();
  
  if (cached.isCacheValid) {
    console.log("✅ Using cached data");
    userId = cached.loginInfo.userId;
    document.getElementById('part2').style.display = 'block'
    document.getElementById('part1').style.display = 'block'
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
        console.log('✅ Dropdown data loaded${dropdownResult.data}',dropdownResult.data);
        // Cache the data
        await cacheLoginData(userId, dropdownResult.data);
        loadDropdownData(dropdownResult.data);
      } else {
        showError(`Failed to load dropdown data: ${dropdownResult.error}`);
      }
    } else {
      console.log("❌ Not logged in");
      userId = null;
      
      // // Show specific error message with timing
      
      // if (loginResult.error) {
      //   showError(`❌ ${loginResult.error}`);
      // } else {
        const loadingContainer = document.getElementById("loading-container");
        loadingContainer.style.display = "none";
        showError("❌ Please login to Mediascan first!");
      // }
    }
  } catch (error) {
    console.error("❌ Login check failed:", error);
    showError("❌ Unable to connect to Mediascan. Please check your internet connection.");
  }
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

/**
 * Add text overlay to screenshot
 */
async function addTextOverlay(screenshot, overlayText) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;

      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0);

      // Text styling
      ctx.font = "16px Arial";
      ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
      ctx.textBaseline = "top";

      const lines = overlayText.split("\n");
      const padding = 8;
      const lineHeight = 20;
      const boxWidth = Math.max(...lines.map(line => ctx.measureText(line).width)) + padding * 2;
      const boxHeight = lines.length * lineHeight + padding * 2;

      // Draw background
      ctx.fillRect(10, 10, boxWidth, boxHeight);

      // Draw text
      ctx.fillStyle = "white";
      lines.forEach((line, index) => {
        ctx.fillText(line, 10 + padding, 10 + padding + index * lineHeight);
      });

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = screenshot;
  });
}




// ============ MEDIA COLLECTION ============

/**
 * Get URLs from current page
 */
async function getUrlsFromPage() {
  try {
    console.log("🔍 Getting URLs from page...");
    
    
    if (infringingUrlContainer) infringingUrlContainer.style.display = "block";
    if (sourceUrlContainer) sourceUrlContainer.style.display = "block";
    if (m3u8UrlContainer) m3u8UrlContainer.style.display = "block";
    
    // Show DDL domain extraction button
    showDDLButton();

    // Get current tab
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    elements.currentInfringingUrlInput.value = tab.url;
    console.log("Tab URL:", tab.url);
    
    const currentInfringingUrlInput = document.getElementById('currentInfringingUrlInput');
    if (currentInfringingUrlInput) {
      currentInfringingUrlInput.value = tab.url;
    }

    // Check for saved edited URLs first
    const savedUrls = await loadEditedUrlsForCurrentTab();

    if (savedUrls) {
      const clearCurrentUrlBtn = document.getElementById('clearCurrentUrlBtn');
      if (clearCurrentUrlBtn) clearCurrentUrlBtn.style.display = "inline-block";
      
      // Restore saved values
      const sourceUrls = savedUrls.sourceUrl ? [savedUrls.sourceUrl] : [];
      populateSourceUrls(sourceUrls);
      
      const currentM3u8UrlInput = document.getElementById('currentM3u8UrlInput');
      if (currentM3u8UrlInput) {
        currentM3u8UrlInput.value = savedUrls.m3u8Url && savedUrls.m3u8Url.length > 0 ? savedUrls.m3u8Url : "No HLS URLs found";
      }
      
      const editM3u8UrlBtn = document.getElementById('editM3u8UrlBtn');
      if (editM3u8UrlBtn) editM3u8UrlBtn.style.display = "inline-block";
      
      const websiteLanguage = document.getElementById('websiteLanguage');
      if (websiteLanguage) websiteLanguage.value = savedUrls.language || "Unknown";
    
      showSuccess("🔄 Restored your edited URLs!");
    } else {
      // Collect media from page
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: collectMediaAndLanguage
      });

      const { iframes, hls, language } = result || { iframes: [], hls: [], language: "Unknown" };
      console.log("📦 Collected from page:", { iframes, hls, language });

      // Update form fields
      populateSourceUrls(iframes);
      
      const currentM3u8UrlInput = document.getElementById('currentM3u8UrlInput');
      if (currentM3u8UrlInput) {
        currentM3u8UrlInput.value = hls.length > 0 ? hls.join("\n") : "No HLS URLs found";
      }
      
      const editM3u8UrlBtn = document.getElementById('editM3u8UrlBtn');
      if (editM3u8UrlBtn) editM3u8UrlBtn.style.display = "inline-block";
      
      const websiteLanguage = document.getElementById('websiteLanguage');
      if (websiteLanguage) websiteLanguage.value = language || "Unknown";
    }

    // Sync DDL Index 1 with updated URLs
    syncDDLIndex1WithSourceUrls();

    // Capture screenshot
    await refreshScreenshot();

  } catch (error) {
    console.error("❌ Error getting URLs:", error);
    populateSourceUrls([]); // Show "No iframe URLs found" message
    
    const currentM3u8UrlInput = document.getElementById('currentM3u8UrlInput');
    if (currentM3u8UrlInput) currentM3u8UrlInput.value = "Error fetching URLs";
    
    const websiteLanguage = document.getElementById('websiteLanguage');
    if (websiteLanguage) websiteLanguage.value = "Unknown";
    
    const infringingUrlContainer = document.getElementById('infringingUrlContainer');
    if (infringingUrlContainer) infringingUrlContainer.style.display = "block";
    
    const currentInfringingUrlInput = document.getElementById('currentInfringingUrlInput');
    if (currentInfringingUrlInput) currentInfringingUrlInput.value = "Unable to fetch";

    // Clear DDL Index 1 on error
    const ddlInput1 = document.getElementById("ddlInput1");
    if (ddlInput1) {
      ddlInput1.value = "";
      console.log("🔄 DDL Index 1 cleared due to URL fetch error");
    }
  }
}



/**
 * Content script function to collect media and language from page
 */
function collectMediaAndLanguage() {
  const iframeUrls = new Set();
  const hlsUrls = new Set();

  // Language detection
  const languageMap = {
    en: "English", hi: "Hindi", fr: "French", es: "Spanish", de: "German",
    zh: "Chinese", ja: "Japanese", ru: "Russian", ar: "Arabic", pt: "Portuguese", it: "Italian"
  };

  let detectedLang = document.documentElement.lang || navigator.language || "unknown";
  detectedLang = detectedLang.toLowerCase().split("-")[0];
  const language = languageMap[detectedLang] || detectedLang;

  try {
    // Collect iframe URLs
    document.querySelectorAll("iframe").forEach(iframe => {
      if (iframe.src && iframe.src.startsWith("http")) {
        iframeUrls.add(iframe.src);
      }
    });

    // Collect HLS URLs
    document.querySelectorAll("*").forEach(element => {
      ["src", "href", "data-src"].forEach(attribute => {
        if (element.hasAttribute(attribute)) {
          const url = element.getAttribute(attribute);
          if (url && url.startsWith("http") && url.includes(".m3u8")) {
            hlsUrls.add(url);
          }
        }
      });
    });
  } catch (error) {
    console.error("❌ Error collecting media:", error);
  }

  return {
    iframes: [...iframeUrls],
    hls: [...hlsUrls],
    language
  };
}


/**
 * Populate source URLs in the UI
 */
function populateSourceUrls(urls) {
  if (!urls || urls.length === 0) {
    // No URLs - hide both inputs
    elements.currentSourceUrlInput.style.display = 'none';
    elements.currentSourceUrlInputSingle.style.display = 'inline-block';
    elements.editSourceUrlBtn.style.display = 'inline-block';
    elements.currentSourceUrlInputSingle.value = "No Source URLs found";
    return;
  }
  
  if (urls.length === 1) {
    // Single URL - show text input
    elements.currentSourceUrlInput.style.display = 'none';
    elements.currentSourceUrlInputSingle.style.display = 'block';
    elements.currentSourceUrlInputSingle.value = urls[0];
    elements.editSourceUrlBtn.style.display = 'inline-block';
  } else {
    // Multiple URLs - show dropdown
    elements.currentSourceUrlInput.style.display = 'block';
    elements.currentSourceUrlInputSingle.style.display = 'none';
    elements.editSourceUrlBtn.style.display = 'inline-block';
    
    // Clear and populate dropdown
    elements.currentSourceUrlInput.innerHTML = '';
    
    // Add URL options (first URL will be selected by default)
    urls.forEach((url, index) => {
      const option = document.createElement('option');
      option.value = url;
      option.textContent = url.length > 60 ? url.substring(0, 60) + '...' : url;
      elements.currentSourceUrlInput.appendChild(option);
    });
    
    // Select first URL by default and set its value
    elements.currentSourceUrlInput.selectedIndex = 0;
    elements.currentSourceUrlInput.value = urls[0]; // Set the first URL as default value
  }
}

/**
   * Get the selected source URL for form submission
   */
function getSelectedSourceUrl() {
  if (elements.currentSourceUrlInput.style.display !== 'none') {
    // Dropdown is visible
    return elements.currentSourceUrlInput.value || '';
  } else if (elements.currentSourceUrlInputSingle.style.display !== 'none') {
    // Single input is visible
    return elements.currentSourceUrlInputSingle.value || '';
  }
  return '';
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
    sourceValue !== "Loading..." &&
    sourceValue !== "Error fetching URLs";
  
  const isM3u8Valid = m3u8Value &&
    m3u8Value !== "No HLS URLs found" &&
    m3u8Value !== "Loading..." &&
    m3u8Value !== "Error fetching URLs";
  
  if (isSourceValid && isM3u8Valid) {
    ddlInput1.value = sourceValue;
    console.log("🔄 DDL Index 1 synced with selected source URL:", sourceValue);
  } else {
    ddlInput1.value = "";
    console.log("🔄 DDL Index 1 cleared (both M3U8 and Source URL required)");
  }
}

/**
 * Refresh screenshot
 */
async function refreshScreenshot() {
  try {
    const screenshotData = await captureScreenshotWithRetry();
    const timestamp = getSystemTimeUTC();

    // Get the correct source URL value (dropdown or single input)
    const sourceUrlInput = document.getElementById("currentSourceUrlInput");
    const sourceUrlSingleInput = document.getElementById("currentSourceUrlInputSingle");
    const sourceUrlValue = sourceUrlInput.style.display !== 'none' ? sourceUrlInput.value : sourceUrlSingleInput.value;
    
    const overlayText = [
      `Current URL: ${document.getElementById("currentInfringingUrlInput").value}`,
      `Source URLs: ${sourceUrlValue}`,
      `M3U8 URLs: ${document.getElementById("currentM3u8UrlInput").value}`,
      `Captured: ${timestamp}`
    ].filter(Boolean).join("\n");

    capturedScreenshotBase64 = await addTextOverlay(screenshotData, overlayText);

    const img = document.getElementById("screenshotPreview");
    img.src = capturedScreenshotBase64;
    img.style.display = "block";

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
    setButtonState(submitButton, { text: "Submitting...", color: "gray", loading: true  });
    console.log("capturedScreenshotBase64---------------");
    // Get form data
    const formData = getFormData();
    
    // Validate form data
    const validation = await validateFormData(formData);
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
    console.log("formData---------------", formData.ddlIndex1);
    // Submit to backend
    const result = await submitDiscoveryData(formData, capturedScreenshotBase64);
    
    if (result.success) {
      showSuccess("Data saved successfully!");
      setButtonState(submitButton, { 
        text: "Success!", 
        color: "green", 
        resetAfter: 2000 
      });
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
function getFormData() {
  const formData = {
    userId: userId,
    clientId: getSelectedValue('client'),
    assetId: getSelectedValue('asset'),
    tvChannelId: getSelectedValue('Tv_Channels'),
    countryId: getSelectedValue('country'),
    searchEngineId: searchengineId,
    languageId: getSelectedValue('language'),
    infringementId: getSelectedValue('infringement'),
    clientShare: getSelectedValue('clientShare'),
    infringingUrl: document.getElementById('currentInfringingUrlInput')?.value || '',
    sourceUrl: getSelectedSourceUrl(),
    keyword: document.getElementById('keywordInput')?.value || '',
    note: document.getElementById('noteInput')?.value || '',
    ddlIndex1: document.getElementById('ddlInput1')?.value || '',
    ddlIndex2: document.getElementById('ddlInput2')?.value || '',
    ddlIndex3: document.getElementById('ddlInput3')?.value || '',
    m3u8Url: document.getElementById('currentM3u8UrlInput')?.value || '',
  };

  // Handle ddlIndex1 override logic
  // const sourceUrl = formData.sourceUrl;
  // const m3u8Url = formData.m3u8Url;
  // const currentDdlIndex1 = document.getElementById('ddlInput1')?.value || '';
  
  // if (sourceUrl && m3u8Url && !currentDdlIndex1) {
  //   // Auto-calculate ddlIndex1 from source URL
  //   const ddlIndex1Value = sourceUrl.split(/[\n,]/)[0].trim();
  //   formData.ddlIndex1 = ddlIndex1Value;
  // }

  return formData;
}

// ============ TEXT FIELD UTILITIES ============
// Text field utilities are now in utils/validation.js module
// These are kept as wrapper functions for backward compatibility

function countWords(text) {
  if (window.countWordsInText) {
    return window.countWordsInText(text);
    } else {
    return text.trim().split(/\s+/).filter(word => word.length > 0).length;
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

  /**
   * Check if we should show the domain extraction button
   */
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
   * Show DDL button when Get URLs is clicked
   */
  function showDDLButton() {
    ddlBtn.style.display = "inline-block";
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
  
  // Expose function globally
  window.showDDLButton = showDDLButton;
}


// ============ MAIN INITIALIZATION ============

/**
 * Initialize the popup
 */
async function initializePopup() {
  console.log("🚀 Initializing popup...");

  try {
    // Initialize dropdowns
    initializeAllDropdowns();

    // Check login and load data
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
    
    // Setup event listeners
    setupEventListeners();
    
    
    // Load saved URLs for current tab
    await loadSavedUrls();
    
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
      } catch(error) {
        console.error("❌ Failed to clear edited URLs data:", error);
        showError("Failed to clear edited URLs data. Please try again.");
      }
    });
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
  if (submitBtn) {
    submitBtn.addEventListener('click', () =>submitForm(capturedScreenshotBase64));
  }
}

/**
 * Load saved URLs for current tab
 */
async function loadSavedUrls() {
  try {
    const savedUrls = await loadEditedUrlsForCurrentTab();
    
    if (savedUrls) {
      console.log("📂 Loading saved URLs for current tab");
      
      // Populate source URLs
      if (savedUrls.sourceUrl) {
        const sourceUrlInput = document.getElementById('currentSourceUrlInput');
        if (sourceUrlInput) {
          sourceUrlInput.value = savedUrls.sourceUrl;
        }
      }
      
      // Populate M3U8 URL
      if (savedUrls.m3u8Url) {
        const m3u8UrlInput = document.getElementById('currentM3u8UrlInput');
        if (m3u8UrlInput) {
          m3u8UrlInput.value = savedUrls.m3u8Url;
        }
      }
      
      // Populate language
      if (savedUrls.language) {
        const languageInput = document.getElementById('websiteLanguage');
        if (languageInput) {
          languageInput.value = savedUrls.language;
        }
      }
    }
    } catch (error) {
    console.error("❌ Failed to load saved URLs:", error);
  }
}

// ============ EDIT BUTTON FUNCTIONALITY for SOURCE URL AND M3U8 URL ============


/**
 * Setup all edit buttons for the application
 */
function setupEditButtons() {
  // Setup M3U8 URL edit button
  createEditButtonHandler(elements.editM3u8UrlBtn, elements.currentM3u8UrlInput, "M3U8 URL");
  
  // Setup source URL edit button (special handling for dropdown vs single input)
  elements.editSourceUrlBtn.addEventListener("click", () => {
    const isDropdownVisible = elements.currentSourceUrlInput.style.display !== 'none';
    const isSingleInputVisible = elements.currentSourceUrlInputSingle.style.display !== 'none';
    
    if (isDropdownVisible) {
      // Handle dropdown edit
      const selectedUrl = elements.currentSourceUrlInput.value;
      if (selectedUrl) {
        // Convert dropdown to editable input temporarily
        elements.currentSourceUrlInput.style.display = 'none';
        elements.currentSourceUrlInputSingle.style.display = 'block';
        elements.currentSourceUrlInputSingle.value = selectedUrl;
        elements.currentSourceUrlInputSingle.readOnly = false;
        elements.currentSourceUrlInputSingle.focus();
        elements.currentSourceUrlInputSingle.select();
        elements.editSourceUrlBtn.textContent = '...';
        elements.editSourceUrlBtn.style.background = '#28a745';
        elements.editSourceUrlBtn.style.transform = 'scale(1.05)';
      }
    } else if (isSingleInputVisible) {
      // Handle single input edit
      const isReadOnly = elements.currentSourceUrlInputSingle.hasAttribute("readonly");
      if (isReadOnly) {
        elements.currentSourceUrlInputSingle.removeAttribute("readonly");
        elements.currentSourceUrlInputSingle.style.background = "#fff";
        elements.currentSourceUrlInputSingle.style.borderColor = "#1a73e8";
        elements.currentSourceUrlInputSingle.style.boxShadow = "0 0 0 2px rgba(26, 115, 232, 0.2)";
        elements.editSourceUrlBtn.textContent = "...";
        elements.editSourceUrlBtn.style.background = "#28a745";
        elements.editSourceUrlBtn.style.transform = "scale(1.05)";
        elements.currentSourceUrlInputSingle.focus();
      } else {
        elements.currentSourceUrlInputSingle.setAttribute("readonly", true);
        elements.currentSourceUrlInputSingle.style.background = "#f9f9f9";
        elements.currentSourceUrlInputSingle.style.borderColor = "#ccc";
        elements.currentSourceUrlInputSingle.style.boxShadow = "none";
        elements.editSourceUrlBtn.textContent = "Edit";
        elements.editSourceUrlBtn.style.background = "#13356e";
        elements.editSourceUrlBtn.style.transform = "scale(1)";
        
        // Trigger DDL sync and screenshot refresh
        syncDDLIndex1WithSourceUrls();
        setTimeout(refreshScreenshot, 200);
      }
    }
  });
  
  // Auto-save for single input when user finishes editing
  elements.currentSourceUrlInputSingle.addEventListener('blur', () => {
    if (!elements.currentSourceUrlInputSingle.readOnly) {
      elements.currentSourceUrlInputSingle.readOnly = true;
      elements.currentSourceUrlInputSingle.style.background = "#f9f9f9";
      elements.currentSourceUrlInputSingle.style.borderColor = "#ccc";
      elements.currentSourceUrlInputSingle.style.boxShadow = "none";
      elements.editSourceUrlBtn.textContent = "Edit";
      elements.editSourceUrlBtn.style.background = "#13356e";
      elements.editSourceUrlBtn.style.transform = "scale(1)";
      
      // Auto-save edited URLs when user exits edit mode
      console.log("Source URL blur event triggered - saving to local storage");
      saveEditedUrlsForCurrentTab(
        elements.currentSourceUrlInputSingle.value,
        elements.currentM3u8UrlInput.value,
        elements.websiteLanguage.value
      );
      
      // Trigger DDL sync and screenshot refresh
      syncDDLIndex1WithSourceUrls();
      setTimeout(refreshScreenshot, 200);
    }
  });
  
  // Setup source URL dropdown change listener
  elements.currentSourceUrlInput.addEventListener('change', () => {
    // Auto-save when dropdown selection changes
    console.log("Source URL dropdown changed - saving to local storage");
    saveEditedUrlsForCurrentTab(
      elements.currentSourceUrlInput.value,
      elements.currentM3u8UrlInput.value,
      elements.websiteLanguage.value
    );
    
    syncDDLIndex1WithSourceUrls();
    setTimeout(refreshScreenshot, 200);
  });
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

      // If this is the M3U8 URL or Source URL, sync DDL Index 1
      if (input === elements.currentM3u8UrlInput || input === elements.currentSourceUrlInputSingle) {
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
      if (input === elements.currentSourceUrlInputSingle || 
          input === elements.currentSourceUrlInput || 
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
      }
    }
  });
}

// ============ KEYWORD DEFAULT FUNCTIONALITY ============

/**
 * Update keyword button visibility based on current default
 */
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

/**
 * Initialize keyword default functionality
 */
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
