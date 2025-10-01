/**
 * Storage Utilities - Chrome storage operations
 * 
 * Handles all Chrome extension storage operations including:
 * - Login data caching with expiration
 * - Dropdown data storage
 * - User preferences and defaults
 * - URL editing history
 */

/**
 * Get cached login data and dropdown data from Chrome storage
 * 
 * Checks if cached data is still valid (login within 24 hours)
 * and if dropdown data exists with actual content
 * 
 * @returns {Object} - Cached data and validity status
 * @returns {Object} returns.loginInfo - User login information
 * @returns {Object} returns.dropdownData - Dropdown options data
 * @returns {boolean} returns.isCacheValid - True if cache is fresh and valid
 */
export async function getCachedLoginData() {
  try {
    // Retrieve cached data from Chrome local storage
    const cached = await chrome.storage.local.get(["loginInfo", "dropdownData"]);
    
    // Check if login info is still valid (within 24 hours)
    const isLoginValid = cached.loginInfo &&
      (Date.now() - cached.loginInfo.timestamp) < 24 * 60 * 60 * 1000;
    
    // Check if dropdown data exists and has actual content
    const hasValidDropdowns = cached.dropdownData &&
      Object.values(cached.dropdownData).some(arr => Array.isArray(arr) && arr.length > 0);

    return {
      loginInfo: cached.loginInfo,
      dropdownData: cached.dropdownData,
      isCacheValid: isLoginValid && hasValidDropdowns
    };
  } catch (error) {
    console.error("❌ Failed to get cached data:", error);
    return { isCacheValid: false };
  }
}

/**
 * Cache login data and dropdown data
 */
export async function cacheLoginData(userId, dropdownData) {
  try {
    await chrome.storage.local.set({
      loginInfo: { userId, timestamp: Date.now() },
      dropdownData
    });
    console.log("✅ Login data cached successfully");
  } catch (error) {
    console.error("❌ Failed to cache data:", error);
  }
}

/**
 * Save edited URLs for current tab
 */
export async function saveEditedUrlsForCurrentTab(sourceUrl, m3u8Url, language) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tab.id;
    const currentUrl = tab.url;
    
    const editedUrlsData = {
      tabId: tabId,
      tabUrl: currentUrl,
      sourceUrl: sourceUrl,
      m3u8Url: m3u8Url,
      language: language,
      timestamp: Date.now()
    };
    
    await chrome.storage.local.set({ editedUrlsData: editedUrlsData });
    console.log(`💾 Saved edited URLs for tab ${tabId}`);
  } catch (error) {
    console.error("❌ Failed to save edited URLs:", error);
  }
}

/**
 * Load edited URLs for current tab
 */
export async function loadEditedUrlsForCurrentTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const tabId = tab.id;
    const currentUrl = tab.url;
    
    const result = await chrome.storage.local.get(['editedUrlsData']);
    let savedData = result.editedUrlsData;
    
    console.log(`🔄 Checking edited URLs for tab ${tabId}`);
    
    // Check if saved data matches current tab and URL
    if (savedData && 
        savedData.tabId === tabId && 
        savedData.tabUrl === currentUrl) {
      console.log(`✅ Restoring edited URLs for tab ${tabId}`);
      return {
        sourceUrl: savedData.sourceUrl,
        m3u8Url: savedData.m3u8Url,
        language: savedData.language
      };
    }
    
    // Clear old data if tab/URL doesn't match
    if (savedData && (savedData.tabId !== tabId || savedData.tabUrl !== currentUrl)) {
      await chrome.storage.local.remove("editedUrlsData");
      console.log(`🗑️ Cleared old data - tab/URL changed`);
    }
    
    return null; // No matching data
  } catch (error) {
    console.error("❌ Failed to load edited URLs:", error);
    return null;
  }
}

/**
 * Clear all edited URLs data
 */
export async function clearEditedUrlsData() {
  try {
    await chrome.storage.local.remove(["editedUrlsData"]);
    console.log("🗑️ Cleared edited URLs data");
  } catch (error) {
    console.error("❌ Failed to clear edited URLs data:", error);
  }
}

/**
 * Save dropdown default selections
 */
export async function saveDropdownDefaults(defaultData) {
  try {
    await chrome.storage.local.set({ dropdownDefaults: defaultData });
    console.log("✅ Defaults saved successfully");
  } catch (error) {
    console.error("❌ Failed to save defaults:", error);
  }
}

/**
 * Load dropdown default selections
 */
export async function loadDropdownDefaults() {
  try {
    const { dropdownDefaults: savedDefaults } = await chrome.storage.local.get(["dropdownDefaults"]);
    return savedDefaults || null;
  } catch (error) {
    console.error("❌ Failed to load defaults:", error);
    return null;
  }
}

/**
 * Delete dropdown default selections
 */
export async function deleteDropdownDefaults() {
  try {
    await chrome.storage.local.remove(["dropdownDefaults"]);
    console.log("🗑️ Defaults deleted");
  } catch (error) {
    console.error("❌ Failed to delete defaults:", error);
  }
}

/**
 * Save keyword default value
 */
export async function saveKeywordDefault(keywordValue) {
  try {
    await chrome.storage.local.set({ keywordDefault: keywordValue });
    console.log("✅ Keyword default saved");
  } catch (error) {
    console.error("❌ Failed to save keyword default:", error);
  }
}

/**
 * Load keyword default value
 */
export async function loadKeywordDefault() {
  try {
    const { keywordDefault } = await chrome.storage.local.get(["keywordDefault"]);
    return keywordDefault || null;
  } catch (error) {
    console.error("❌ Failed to load keyword default:", error);
    return null;
  }
}

/**
 * Delete keyword default value
 */
export async function deleteKeywordDefault() {
  try {
    await chrome.storage.local.remove(["keywordDefault"]);
    console.log("🗑️ Keyword default deleted");
  } catch (error) {
    console.error("❌ Failed to delete keyword default:", error);
  }
}

/**
 * Convert base64 string to Blob for file uploads
 */
export function convertBase64ToBlob(base64, mimeType = "image/png") {
  try {
    // Remove data URL prefix if present
    const base64Data = base64.includes(',') ? base64.split(',')[1] : base64;
    const byteCharacters = atob(base64Data);
    const byteArrays = [];

    // Process in chunks of 512 bytes
    for (let offset = 0; offset < byteCharacters.length; offset += 512) {
      const slice = byteCharacters.slice(offset, offset + 512);
      const byteNumbers = new Array(slice.length);
      
      for (let i = 0; i < slice.length; i++) {
        byteNumbers[i] = slice.charCodeAt(i);
      }
      
      byteArrays.push(new Uint8Array(byteNumbers));
    }

    return new Blob(byteArrays, { type: mimeType });
  } catch (error) {
    console.error("❌ Failed to convert base64 to blob:", error);
    throw new Error("Invalid base64 string provided");
  }
}


//  Simple check function
// Check if a client is a Nagra client
export async function checkIsNagraClient(clientId) {
  // Fetch only dropdownData from local storage
  const { dropdownData } = await chrome.storage.local.get("dropdownData");

  // Find the client by clientId
  const client = dropdownData.clients.find(c => c.id === clientId);
  console.log("🗂 Client:--------------------------", client);

  // Return the boolean or false if client not found
  return client ? client.isNagraClient : false;
}