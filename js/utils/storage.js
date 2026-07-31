/**
 * Storage Utilities - Chrome storage operations
 * 
 * Handles all Chrome extension storage operations including:
 * - Login data caching with expiration
 * - Dropdown data storage
 * - User preferences and defaults
 * - URL editing history
 */

import { DB_CONFIG } from '../config.js';
import { SOCIAL_PLATFORMS } from '../platforms.js';
import { dataURLToBlob } from './imageUtils.js';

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
    console.error("Failed to get cached data:", error);
    return { isCacheValid: false };
  }
}

/**
 * Cache login data and dropdown data
 */
export async function cacheLoginData(userId, dropdownData, userName = "") {
  try {
    await chrome.storage.local.set({
      loginInfo: { userId, userName, timestamp: Date.now() },
      dropdownData
    });
    console.log("Login data cached successfully with user:", userName);
  } catch (error) {
    console.error("Failed to cache data:", error);
  }
}


/**
 * Save dropdown default selections
 */
export async function saveDropdownDefaults(defaultData) {
  try {
    await chrome.storage.local.set({ dropdownDefaults: defaultData });
    console.log("Defaults saved successfully");
  } catch (error) {
    console.error("Failed to save defaults:", error);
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
    console.error("Failed to load defaults:", error);
    return null;
  }
}

/**
 * Delete dropdown default selections
 */
export async function deleteDropdownDefaults() {
  try {
    await chrome.storage.local.remove(["dropdownDefaults"]);
    console.log("Defaults deleted");
  } catch (error) {
    console.error("Failed to delete defaults:", error);
  }
}

/**
 * Save keyword default value
 */
export async function saveKeywordDefault(keywordValue) {
  try {
    await chrome.storage.local.set({ keywordDefault: keywordValue });
    console.log("Keyword default saved");
  } catch (error) {
    console.error("Failed to save keyword default:", error);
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
    console.error("Failed to load keyword default:", error);
    return null;
  }
}

/**
 * Delete keyword default value
 */
export async function deleteKeywordDefault() {
  try {
    await chrome.storage.local.remove(["keywordDefault"]);
    console.log("Keyword default deleted");
  } catch (error) {
    console.error("Failed to delete keyword default:", error);
  }
}

/**
 * Convert a base64 / data-URL string to a compressed JPEG Blob for uploads.
 * Uses dataURLToBlob (fetch-based, C++ speed) for the base64→Blob step,
 * then OffscreenCanvas for JPEG recompression.
 */
export async function convertBase64ToBlob(base64, mimeType = "image/jpeg", quality = 0.6) {
  try {
    // Ensure we have a full data URL so dataURLToBlob can fetch it.
    // If raw base64 was passed (no comma), assume PNG and add the prefix.
    const dataUrl = base64.includes(',') ? base64 : `data:image/png;base64,${base64}`;
    const originalBlob = await dataURLToBlob(dataUrl);

    // Compress using OffscreenCanvas (JPEG recompression)
    const bitmap = await createImageBitmap(originalBlob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0);

    const compressedBlob = await canvas.convertToBlob({ type: mimeType, quality });

    console.log(`Compressed screenshot from ${(originalBlob.size / 1024).toFixed(1)}KB → ${(compressedBlob.size / 1024).toFixed(1)}KB`);
    return compressedBlob;
  } catch (error) {
    console.error("Failed to convert or compress base64:", error);
    throw new Error("Invalid base64 string provided");
  }
}

//  Simple check function
// Check if a client is a Nagra client.
// Guarded against missing dropdownData: on a fresh install (before login) the cached
// dropdown data is empty, so we return false instead of throwing a TypeError.
export async function checkIsNagraClient(clientId) {
  try {
    // Fetch only dropdownData from local storage
    const { dropdownData } = await chrome.storage.local.get("dropdownData");

    if (!dropdownData || !Array.isArray(dropdownData.clients)) {
      return false;
    }

    // Find the client by clientId
    const client = dropdownData.clients.find(c => c && c.id === clientId);

    // Return the boolean or false if client not found
    return client ? !!client.isNagraClient : false;
  } catch (error) {
    console.error("checkIsNagraClient failed:", error);
    return false;
  }
}

// ===================================IndexedDb Config================================

// Store name helper
export function getStoreName(platform) {
  return `${platform}_jobs`;
}

// Keep one open connection for reuse
let dbPromise = null;

// ---------- OPEN DB ----------
export function openDB() {
  if (dbPromise) return dbPromise;

  console.log("Opening IndexedDB...");
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_CONFIG.NAME, DB_CONFIG.VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      console.log("onupgradeneeded: creating stores...");

      for (const platform of SOCIAL_PLATFORMS) {
        const storeName = getStoreName(platform);
        if (!db.objectStoreNames.contains(storeName)) {
          console.log("Creating store:", storeName);
          const store = db.createObjectStore(storeName, { keyPath: "url" });
          store.createIndex("status", "status");
          store.createIndex("checked", "checked");
          store.createIndex("urlId", "urlId");
        }
      }
    };

    request.onsuccess = (event) => {
      console.log("IndexedDB opened successfully:", DB_CONFIG.NAME);
      resolve(event.target.result);
    };

    request.onerror = (event) => {
      console.error("IndexedDB open failed:", event.target.error);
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
      console.log("Added new job:", job);
      resolve(job);
    };
    request.onerror = (event) => {
      console.error("Failed to add job:", event.target.error);
      reject(event.target.error);
    };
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
// Returns a Promise that resolves only AFTER the IDB put has completed (true on
// success, false if the job wasn't found). Previously this was async-but-fire-and-
// forget: callers `await updateJob(...)` got undefined and couldn't detect a failed
// put, leaving jobs stuck as "pending" so automation retried them forever.
export async function updateJob(url, platform, updates) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readwrite");
  const store = tx.objectStore(getStoreName(platform));

  return new Promise((resolve, reject) => {
    const getReq = store.get(url);
    getReq.onsuccess = () => {
      const job = getReq.result;
      if (!job) { resolve(false); return; }
      Object.assign(job, updates, { lastUpdated: Date.now() });
      const putReq = store.put(job);
      putReq.onsuccess = () => {
        console.log("Updated job:", job);
        resolve(true);
      };
      putReq.onerror = (e) => {
        console.error("Update put failed:", e.target.error);
        reject(e.target.error);
      };
    };
    getReq.onerror = (e) => {
      console.error("Update get failed:", e.target.error);
      reject(e.target.error);
    };
  });
}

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
        console.log(`Deleted job (${platform}):`, url);
        resolve(true);
      };

      request.onerror = (event) => {
        console.error("Failed to delete job:", event.target.error);
        reject(event.target.error);
      };
    });
  } catch (err) {
    console.error("Error in deleteJob:", err);
    throw err;
  }
}

// ---------- CLEAR ALL JOBS ----------
// Deletes every URL record for the given platform from IndexedDB.
export async function clearAllJobs(platform) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readwrite");
  const store = tx.objectStore(getStoreName(platform));

  return new Promise((resolve, reject) => {
    const request = store.clear();
    request.onsuccess = () => {
      console.log(`Cleared all jobs for platform: ${platform}`);
      resolve(true);
    };
    request.onerror = (event) => {
      console.error("Failed to clear jobs:", event.target.error);
      reject(event.target.error);
    };
  });
}


// ---------- GET NEXT PENDING ----------
// Resolves with the pending jobs, or REJECTS on IDB error. Previously there was no
// onerror handler, so on a DB error the promise never settled and automation.js's
// `await` hung forever.
export async function getNextPendingJobs(platform, limit = 5) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readonly");
  const store = tx.objectStore(getStoreName(platform));
  const index = store.index("status");

  const jobs = [];
  const request = index.openCursor(IDBKeyRange.only("pending"));
  return new Promise((resolve, reject) => {
    request.onsuccess = (event) => {
      const cursor = event.target.result;
      if (cursor && jobs.length < limit) {
        jobs.push(cursor.value);
        cursor.continue();
      } else {
        resolve(jobs);
      }
    };
    request.onerror = (e) => reject(e.target.error);
  });
}

// ---------- MARK JOBS AS PROCESSING ----------
// Atomically promote a list of URLs from "pending" to "processing" so a
// second concurrent enqueue() call cannot pick up the same URLs. Resolves
// with the list of {url, cookies} that were successfully marked.
export async function markJobsProcessing(urls, platform) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readwrite");
  const store = tx.objectStore(getStoreName(platform));
  await Promise.all(urls.map(url =>
    new Promise((resolve) => {
      const getReq = store.get(url);
      getReq.onsuccess = () => {
        const job = getReq.result;
        if (job && job.status === 'pending') {
          job.status = 'processing';
          job.lastUpdated = Date.now();
          store.put(job);
        }
        resolve();
      };
      getReq.onerror = () => resolve();
    })
  ));
  await new Promise((resolve) => { tx.oncomplete = () => resolve(); tx.onerror = () => resolve(); });
}

// ---------- GET PROCESSING JOBS ----------
// Returns all jobs currently in "processing" status. Used at service worker
// startup to detect orphaned batches (native host crashed) so they can be
// reset back to "pending" for user retry.
export async function getProcessingJobs(platform) {
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readonly");
  const store = tx.objectStore(getStoreName(platform));
  const index = store.index("status");

  const jobs = [];
  return new Promise((resolve, reject) => {
    const req = index.openCursor(IDBKeyRange.only("processing"));
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) { jobs.push(cursor.value); cursor.continue(); }
      else resolve(jobs);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

// ---------- RESET PROCESSING JOBS ----------
// Called at service worker startup. Moves any "processing" jobs back to
// "pending" since the native host is no longer alive to handle them.
export async function resetProcessingJobs(platform) {
  const jobs = await getProcessingJobs(platform);
  if (jobs.length === 0) return 0;
  const db = await openDB();
  const tx = db.transaction(getStoreName(platform), "readwrite");
  const store = tx.objectStore(getStoreName(platform));
  await Promise.all(jobs.map(job =>
    new Promise((resolve) => {
      job.status = 'pending';
      job.lastUpdated = Date.now();
      const req = store.put(job);
      req.onsuccess = resolve;
      req.onerror = resolve;
    })
  ));
  await new Promise((resolve) => { tx.oncomplete = () => resolve(); });
  return jobs.length;
}