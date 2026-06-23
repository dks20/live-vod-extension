/**
 * API Calls - Sports Extension
 * 
 * Handles all communication with the backend server including:
 * - User authentication and login status
 * - Fetching dropdown data (clients, countries, languages, etc.)
 * - Fetching assets for selected clients
 * - Submitting discovery data with screenshots
 */

import { convertBase64ToBlob } from './js/utils/storage.js';
import { updateJob } from './js/utils/storage.js';
import { isSocialPlatform, API_ENDPOINT, isMarketplacePlatform } from './js/config.js';
import { generateFailedUrlsReport, createDownloadSummary } from './js/utils/csvExport.js';

/**
 * Check if user is logged in to the backend
 * 
 * Makes a request to verify user authentication status
 * Uses credentials: "include" to send cookies for session validation
 * 
 * @returns {Object} - Login status result
 * @returns {boolean} returns.success - True if user is logged in
 * @returns {string} returns.userId - User ID if logged in
 * @returns {string} returns.message - Status message from server
 */
export async function checkLoginStatus() {
  try {
    console.log("🔐 Checking login status...");

    // Check authentication status with cookies
    const response = await fetch(`https://${API_ENDPOINT}/api/checkLoggedIn/status`, {
      method: "GET",
      credentials: "include" // Include cookies for session validation
    });

    const result = await response.json();
    console.log("🔐 Login result:", result);

    // Check if login was successful
    if (result.message === "User Logged In!") {
      return {
        success: true,
        userId: result.data.userId,
        message: result.message
      };
    } else {
      return {
        success: false,
        message: "User not logged in"
      };
    }
  } catch (error) {
    console.error("❌ Login check failed:", error);
    return {
      success: false,
      error: error.message
    };
  }
}

/**
 * Fetch all dropdown data (clients, channels, countries, etc.)
 */
export async function fetchDropdownData() {
  try {
    console.log("📡 Fetching dropdown data...");

    const response = await fetch(`https://${API_ENDPOINT}/api/discovery/dropdowns`);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const data = await response.json();
    console.log("📦 Dropdown data received:", data);

    // Validate and ensure all required fields exist
    const requiredFields = ['clients', 'channels', 'countries', 'searchengines', 'infringementtypes', 'languages'];
    for (const field of requiredFields) {
      if (!data[field] || !Array.isArray(data[field])) {
        console.warn(`⚠️ Missing ${field} data`);
        data[field] = [];
      }
    }

    return {
      success: true,
      data: data
    };
  } catch (error) {
    console.error("❌ Failed to fetch dropdown data:", error);

    // Return empty structure on error
    const emptyData = {
      clients: [],
      channels: [],
      countries: [],
      searchengines: [],
      infringementtypes: [],
      languages: []
    };

    return {
      success: false,
      data: emptyData,
      error: error.message
    };
  }
}

/**
 * Fetch assets for a specific client
 */
export async function fetchAssets(clientId) {
  try {
    console.log(`📡 Getting assets for client: ${clientId}`);

    const formData = new FormData();
    formData.append('client_id', clientId);

    const response = await fetch(`https://${API_ENDPOINT}/api/discovery/assets`, {
      method: 'POST',
      body: formData
    });

    const result = await response.json();
    console.log("________________", result)
    const assets = result.assets || [];

    console.log(`📦 Found ${assets.length} assets`);

    return {
      success: true,
      data: assets
    };
  } catch (error) {
    console.error("❌ Failed to get assets:", error);
    return {
      success: false,
      data: [],
      error: error.message
    };
  }
}

/**
 * Submit discovery data with screenshot
 */
export async function submitDiscoveryData(formData, screenshotBase64, currentPlatform) {
  try {
    console.log("📤 Submitting discovery data...", formData, screenshotBase64);

    console.log("Original screenshot size:", screenshotBase64.length / 1024, "KB");
    // Convert base64 to blob and create file
    const blob = await convertBase64ToBlob(screenshotBase64, "image/jpeg", 0.6);
    console.log("Compressed blob size:", blob.size / 1024, "KB");

    const screenshotFile = new File([blob], "screenshot.png", { type: "image/png" });

    // Build FormData for submission
    const submitData = new FormData();
    submitData.append("screenshot", screenshotFile);

    // Add all form data
    Object.entries(formData).forEach(([key, value]) => {
      if (Array.isArray(value)) {
        value.forEach(v => submitData.append(key, v));
      } else {
        if (value !== null && value !== undefined && value !== "") {
          submitData.append(key, value);
        }
      }
    });

    console.log("📤 Submitting discovery data...", submitData);
    var response = null;

    if (isSocialPlatform(currentPlatform) || isMarketplacePlatform(currentPlatform)) {

      // For marketplace platforms, map the endpoint parameter to 'marketplace'
      const endpointPlatform = isMarketplacePlatform(currentPlatform) ? 'marketplace' : currentPlatform;

      response = await fetch(`https://${API_ENDPOINT}/api/saveURLs/${endpointPlatform}`, {
        method: 'POST',
        body: submitData
      });

      const result = await response.json();
      console.log("📩 Backend Response:", result);
      if (response.ok) {
        if (result.data.successUrls && result.data.successUrls.length > 0) {
          return {
            success: true,
          };
        } else if (result.data.failedURLs && result.data.failedURLs.length > 0) {
          console.log("result.data.failedURLs", [...result.data.failedURLs, `added: ${result.data.successUrls.length} URLs`]);
          return {
            success: false,
            error: "URL already exists",
            errorMessages: "URL already exists"
          };
        }
      } else if (!response.ok) {
        return {
          success: false,
          error: "Failed to submit data"
        };
      }
    } else {
      response = await fetch(`https://${API_ENDPOINT}/api/discovery/save`, {
        method: "POST",
        body: submitData
      });
      console.log("📩 Raw Backend Response:", response);
      const result = await response.json();
      console.log("📩 Backend Response:", result);

      if (!response.ok) {
        return {
          success: false,
          error: result.error || "Failed to submit data"
        };
        // When all urls failed 
      } else if (response.ok && result.numberOfURLsAdded === 0) {
        // Handle URL submission errors
        console.log(`No urls added because ${result.urLsNotInserted[0].reason}`)

        return {
          success: false,
          error: `No urls added because ${result.urLsNotInserted[0].Reason}`,
        };
      } else if (response.ok && result.numberOfURLsAdded > 0 && result.urLsNotInserted && result.urLsNotInserted.length > 0) {
        // Partial success: some URLs added, some failed
        const failedCount = result.urLsNotInserted.length;

        // If more than 2 failed URLs, download CSV
        if (failedCount > 2) {
          const metadata = {
            assetName: result.assetName || 'unknown',
            clientName: result.clientName || 'unknown'
          };

          generateFailedUrlsReport(result.urLsNotInserted, metadata);

          return {
            success: true,
            partialSuccess: true,
            message: createDownloadSummary(failedCount, result.numberOfURLsAdded)
          };
        } else {
          // For 2 or fewer errors, show on screen
          const formattedErrors = result.urLsNotInserted.map(item => {
            const sourceUrl = item['Source URL'] || 'Unknown URL';
            const reason = item.Reason || 'Unknown reason';
            return `${sourceUrl} - ${reason}`;
          });

          formattedErrors.push(`✅ Successfully added: ${result.numberOfURLsAdded} URLs`);

          return {
            success: true,
            partialSuccess: true,
            errorMessages: formattedErrors
          };
        }
      }

      return {
        success: true,
      };

      // return {
      //   success: true,
      //   data: result
      // };
    }

  } catch (error) {
    console.error("❌ Submission failed:", error);
    return {
      success: false,
      error: error.message
    };
  }
}

export const validateURLs = async (formData, platform) => {
  console.log("formData in validateURLs", formData, formData.urls);

  // Build FormData for submission
  const submitData = new FormData();

  Object.entries(formData).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach(v => submitData.append(key, v));

    } else {
      // ✅ Append normal fields (string, boolean, etc.)
      // Skip null or undefined values (Omitting them)
      if (value !== null && value !== undefined) {
        submitData.append(key, value);
      }
    }
  });

  // Debug: see what is being appended
  for (const [key, val] of submitData.entries()) {
    console.log("FD:", key, val);
  }

  console.log("Uploading file to server....................", submitData.urls);
  try {
    const response = await fetch(`https://${API_ENDPOINT}/api/saveURLs/${platform}`, {
      // const response = await fetch("https://webhook.site/6094635d-6d29-4113-9629-36cdf9de5e5b", {
      method: 'POST',
      body: submitData
    });

    if (!response.ok) {
      // Server returned a non-200 response
      const text = await response.text();
      throw new Error(`Server error: ${response.status} - ${text}`);
    }

    const res = await response.json();
    console.log("Response from saveURLs API:", res);

    const { failedURLs = [], successUrls = [] } = res.data;

    //🔹 Update successful URLs
    for (const item of successUrls) {
      // Dynamically check common URL keys returned by the backend
      let rawUrl = item.sourceURL || item.videoURL || item.videoUrl || item.url || item.tiktokUrl || item.source_url_link || "";

      const sourceURL = rawUrl;
      console.log("sourceURL", sourceURL);

      if (!sourceURL) {
        console.warn("⚠️ Missing source URL in success item:", item);
        continue;
      }

      await updateJob(sourceURL, platform, {
        checked: true,
        error: null,
      });
    }

    // 🔹 Update failed URLs
    for (const item of failedURLs) {
      const failedSourceUrl = item["Source URL"] || item.sourceURL || "";

      // const sourceURL =
      //   platform === "youtube"
      //     ? (rawFailedUrl.endsWith("/") ? rawFailedUrl.slice(0, -1) : rawFailedUrl)
      //     : rawFailedUrl;
      console.log("failedSourceUrl", failedSourceUrl, platform);
      const reason = item.Reason || "Unknown error";

      if (!failedSourceUrl) {
        console.warn("⚠️ Missing Source URL in failed item:", item);
        continue;
      }

      await updateJob(failedSourceUrl, platform, {
        status: "failed",
        checked: true,
        // urlId: item.id || null,
        error: reason,
      });
    }
    console.log("✅ All jobs updated successfully in IndexedDB");

    // ✅ Return clear structured result
    return {
      success: true,
      message: "All URLs processed successfully",
      data: { successUrls, failedURLs },
    };
  } catch (error) {
    console.error('Error uploading file:', error);
    // ❌ Return structured error for popup to handle
    return {
      success: false,
      message: error.message || "Unexpected error",
      error,
    };
  }
}


// export const saveURLsToServer = async (formData, platform) => {
//   console.log("formData in api.js", formData, formData.urls);

//   // ✅ Build a plain object where `urls` stays an array
//   const submitData = {
//     ...formData,
//     urls: Array.isArray(formData.urls) ? formData.urls : [formData.urls],
//   };

//   console.log("Uploading file to server....................", submitData);

//   try {
//     const response = await fetch(`https://${API_ENDPOINT}/api/saveURLs/${platform}`, {
//       method: "POST",
//       headers: { "Content-Type": "application/json" },
//       body: JSON.stringify(submitData), // ✅ this keeps urls as array
//     });

//     const res = await response.json().catch(() => ({}));
//     console.log("Response from saveURLs API:", res);
//     return res;
//   } catch (error) {
//     console.error("Error uploading file:", error);
//     return { errorMessage: error };
//   }
// };


// // Export API functions as ES6 module
// export { checkLoginStatus, fetchDropdownData, fetchAssets, submitDiscoveryData };

// console.log("✅ API module loaded - 4 API functions exported");