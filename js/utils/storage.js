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

export async function getYoutubeUrls() {
  try {
    //  Retrieve youtube urls from Chrome local storage
    const cached = await chrome.storage.local.get(["youtube_urls"]);
    console.log("here are the cached urls", cached);
    return cached.youtube_urls || [];
  } catch (error) {
    console.error("❌ Failed to clear cached data:", error);
    return null;
  }
}

// /**
//  * Save edited URLs for current tab
//  */
// export async function saveEditedUrlsForCurrentTab(sourceUrl, m3u8Url, language) {
//   try {
//     const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
//     const tabId = tab.id;
//     const currentUrl = tab.url;

//     const editedUrlsData = {
//       tabId: tabId,
//       tabUrl: currentUrl,
//       sourceUrl: sourceUrl,
//       m3u8Url: m3u8Url,
//       language: language,
//       timestamp: Date.now()
//     };

//     await chrome.storage.local.set({ editedUrlsData: editedUrlsData });
//     console.log(`💾 Saved edited URLs for tab ${tabId}`);
//   } catch (error) {
//     console.error("❌ Failed to save edited URLs:", error);
//   }
// }

// /**
//  * Load edited URLs for current tab
//  */
// export async function loadEditedUrlsForCurrentTab() {
//   try {
//     const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
//     const tabId = tab.id;
//     const currentUrl = tab.url;

//     const result = await chrome.storage.local.get(['editedUrlsData']);
//     let savedData = result.editedUrlsData;

//     console.log(`🔄 Checking edited URLs for tab ${tabId}`);

//     // Check if saved data matches current tab and URL
//     if (savedData &&
//       savedData.tabId === tabId &&
//       savedData.tabUrl === currentUrl) {
//       console.log(`✅ Restoring edited URLs for tab ${tabId}`);
//       return {
//         sourceUrl: savedData.sourceUrl,
//         m3u8Url: savedData.m3u8Url,
//         language: savedData.language
//       };
//     }

//     // Clear old data if tab/URL doesn't match
//     if (savedData && (savedData.tabId !== tabId || savedData.tabUrl !== currentUrl)) {
//       await chrome.storage.local.remove("editedUrlsData");
//       console.log(`🗑️ Cleared old data - tab/URL changed`);
//     }

//     return null; // No matching data
//   } catch (error) {
//     console.error("❌ Failed to load edited URLs:", error);
//     return null;
//   }
// }

// /**
//  * Clear all edited URLs data
//  */
// export async function clearEditedUrlsData() {
//   try {
//     await chrome.storage.local.remove(["editedUrlsData"]);
//     console.log("🗑️ Cleared edited URLs data");
//   } catch (error) {
//     console.error("❌ Failed to clear edited URLs data:", error);
//   }
// }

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
/**
 * Convert base64 string to a compressed JPEG Blob for uploads
 */
export async function convertBase64ToBlob(base64, mimeType = "image/jpeg", quality = 0.6) {
  try {
    // 🧩 Step 1: Remove data URL prefix if present
    const base64Data = base64.includes(',') ? base64.split(',')[1] : base64;
    const byteCharacters = atob(base64Data);
    const byteArrays = [];

    // 🧱 Step 2: Convert base64 to binary data
    for (let offset = 0; offset < byteCharacters.length; offset += 512) {
      const slice = byteCharacters.slice(offset, offset + 512);
      const byteNumbers = new Array(slice.length);
      for (let i = 0; i < slice.length; i++) {
        byteNumbers[i] = slice.charCodeAt(i);
      }
      byteArrays.push(new Uint8Array(byteNumbers));
    }

    // 🧱 Step 3: Create a temporary PNG Blob
    const originalBlob = new Blob(byteArrays, { type: "image/png" });

    // 🧩 Step 4: Compress using OffscreenCanvas (JPEG)
    const bitmap = await createImageBitmap(originalBlob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);

    // 🧩 Step 5: Export as compressed JPEG Blob
    const compressedBlob = await canvas.convertToBlob({
      type: mimeType,
      quality, // 0.3–0.8 range recommended
    });

    console.log(
      `🖼️ Compressed screenshot from ${(originalBlob.size / 1024).toFixed(1)}KB → ${(compressedBlob.size / 1024).toFixed(1)}KB`
    );

    return compressedBlob;
  } catch (error) {
    console.error("❌ Failed to convert or compress base64:", error);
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

// ===================================IndexedDb Config================================

const DB_NAME = "AllUrlsAutomationDB";
const DB_VERSION = 5; // bump version when changing structure
const PLATFORMS = ["youtube", "instagram", "twitter", "facebook"];

// Store name helper
export function getStoreName(platform) {
  return `${platform}_jobs`;
}

// Keep one open connection for reuse
let dbPromise = null;

// ---------- OPEN DB ----------
export function openDB() {
  if (dbPromise) return dbPromise;

  console.log("🟢 Opening IndexedDB...");
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      console.log("🆕 onupgradeneeded: creating stores...");

      for (const platform of PLATFORMS) {
        const storeName = getStoreName(platform);
        if (!db.objectStoreNames.contains(storeName)) {
          console.log("🧱 Creating store:", storeName);
          const store = db.createObjectStore(storeName, { keyPath: "url" });
          store.createIndex("status", "status");
          store.createIndex("checked", "checked");
          store.createIndex("urlId", "urlId");
        }
      }
    };

    request.onsuccess = (event) => {
      console.log("✅ IndexedDB opened successfully:", DB_NAME);
      resolve(event.target.result);
    };

    request.onerror = (event) => {
      console.error("❌ IndexedDB open failed:", event.target.error);
      reject(event.target.error);
    };
  });

  return dbPromise;
}


// Add a new URL record
// --- Add a job ---
export async function addJob(url, platform = "youtube") {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readwrite");
  const store = tx.objectStore(getStoreName(platform));

  const job = {
    url,
    platform,
    urlId: null,
    status: "pending",
    checked: false,
    retryCount: 0,
    error: null,
    createdAt: Date.now()
  };

  return new Promise((resolve, reject) => {
    const request = store.add(job);
    request.onsuccess = () => {
      console.log("✅ Added new job:", job);
      resolve(job);
    };
    request.onerror = (event) => {
      console.error("❌ Failed to add job:", event.target.error);
      reject(event.target.error);
    };
  });
}

// ---------- CHECK IF JOB EXISTS ----------
export async function jobExists(url, platform = "youtube") {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readonly");
  const store = tx.objectStore(getStoreName(platform));

  return new Promise((resolve, reject) => {
    const req = store.get(url);
    req.onsuccess = () => resolve(!!req.result);
    req.onerror = (e) => reject(e.target.error);
  });
}

// ---------- GET ALL JOBS ----------
export async function getAllJobs(platform) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readonly");
  const store = tx.objectStore(getStoreName(platform));

  return new Promise((resolve, reject) => {
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = (event) => reject(event.target.error);
  });
}

// ---------- UPDATE JOB ----------
export async function updateJob(url, platform, updates) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readwrite");
  const store = tx.objectStore(getStoreName(platform));

  const getReq = store.get(url);
  getReq.onsuccess = () => {
    const job = getReq.result;
    if (!job) return;
    Object.assign(job, updates, { lastUpdated: Date.now() });
    store.put(job);
    console.log("🔄 Updated job:", job);
  };
  getReq.onerror = (e) => console.error("❌ Update failed:", e.target.error);
}

// // ---------- STORE SCREENSHOT BLOB ----------
// export async function storeScreenshotBlob(url, platform, blob) {
//   const db = await openDB();
//   const storeName = getStoreName(platform);
//   const tx = db.transaction(storeName, "readwrite");
//   const store = tx.objectStore(storeName);

//   return new Promise((resolve, reject) => {
//     const getReq = store.get(url);
//     getReq.onsuccess = () => {
//       const job = getReq.result;
//       if (!job) return reject(`Job not found for ${url}`);
//       job.screenshotBlob = blob;
//       job.status = "captured";
//       job.lastUpdated = Date.now();
//       const putReq = store.put(job);
//       putReq.onsuccess = () => {
//         console.log(`🖼️ Screenshot stored for ${url}`);
//         resolve(true);
//       };
//       putReq.onerror = (e) => reject(e.target.error);
//     };
//     getReq.onerror = (e) => reject(e.target.error);
//   });
// }

// // ---------- GET SCREENSHOT BLOB ----------
// export async function getScreenshotBlob(url, platform) {
//   const db = await openDB();
//   const storeName = getStoreName(platform);
//   const tx = db.transaction(storeName, "readonly");
//   const store = tx.objectStore(storeName);

//   return new Promise((resolve, reject) => {
//     const req = store.get(url);
//     req.onsuccess = () => {
//       const job = req.result;
//       if (!job || !job.screenshotBlob) return resolve(null);
//       resolve(job.screenshotBlob);
//     };
//     req.onerror = (e) => reject(e.target.error);
//   });
// }


// ---------- DELETE JOB ----------
export async function deleteJob(url, platform = "youtube") {
  try {
    const db = await openDB();
    const storeName = getStoreName(platform);
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);

    return new Promise((resolve, reject) => {
      const request = store.delete(url);

      request.onsuccess = () => {
        console.log(`🗑️ Deleted job (${platform}):`, url);
        resolve(true);
      };

      request.onerror = (event) => {
        console.error("❌ Failed to delete job:", event.target.error);
        reject(event.target.error);
      };
    });
  } catch (err) {
    console.error("💥 Error in deleteJob:", err);
    throw err;
  }
}


// ---------- GET NEXT PENDING ----------
export async function getNextPendingJobs(platform, limit = 5) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readonly");
  const store = tx.objectStore(getStoreName(platform));
  const index = store.index("status");

  const jobs = [];
  const request = index.openCursor(IDBKeyRange.only("pending"));
  return new Promise((resolve) => {
    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor && jobs.length < limit) {
        jobs.push(cursor.value);
        cursor.continue();
      } else {
        resolve(jobs);
      }
    };
  });
}