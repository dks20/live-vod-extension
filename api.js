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

// Backend server endpoint
const API_ENDPOINT = '172.168.1.64';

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
    console.log("________________",result)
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
export async function submitDiscoveryData(formData, screenshotBase64,currentPage) {
  try {
    console.log("📤 Submitting discovery data...",formData,screenshotBase64);

    // Convert base64 to blob and create file
    const blob = convertBase64ToBlob(screenshotBase64);
    const screenshotFile = new File([blob], "screenshot.png", { type: "image/png" });

    // Build FormData for submission
    const submitData = new FormData();
    submitData.append("screenshot", screenshotFile);
    
    // Add all form data
    Object.entries(formData).forEach(([key, value]) => {
      console.log("key :", key,"value :", value);
    
      submitData.append(key, value);
    });

    console.log("📤 Submitting discovery data...",submitData);

    var response = null;

    if (currentPage == "youtube" || currentPage == "facebook"){
      response = await fetch(`https://${API_ENDPOINT}/api/saveURLs/${currentPage}`, {
                 method: 'POST',
                 body: submitData
      });
    }else{ 
      response = await fetch(`https://${API_ENDPOINT}/api/discovery/save`, {
        method: "POST",
        body: submitData
      });
    }

    console.log("📩 Backend Response:", response);

    if (!response.ok) {
      const errorBody = await response.json(); 
      console.error("📩 Backend JSON Error Body:", errorBody);
      
      // Handle URL submission errors
      if (errorBody.urLsNotInserted && errorBody.urLsNotInserted.length > 0) {
        console.log("errorBody.urLsNotInserted", [...errorBody.urLsNotInserted , `added: ${errorBody.urlsAdded} URLs`]);
        return {
          success: false,
          error: "URL submission failed",
          errorMessages: [...errorBody.urLsNotInserted , `added: ${errorBody.urlsAdded} URLs`]
        };
      }
      
      return {
        success: false,
        error: "Failed to submit data"
      };
    }

    const result = await response.json();
    console.log("📩 Backend Response:", result);

    return {
      success: true,
      data: result
    };
  } catch (error) {
    console.error("❌ Submission failed:", error);
    return {
      success: false,
      error: error.message
    };
  }
}

export const saveURLsToServer = async (formData , platform) => {
        console.log("Uploading file to server...................." , formData );
        try {
            // const response = await fetch(`https://${API_ENDPOINT}/api/saveURLs/${platform}`, {
            const response = await fetch("https://webhook.site/d31711bc-879a-4056-9e3c-e6142115f170",{
                method: 'POST',
                body: formData
            });
            console.log("Response from saveURLs API:", response);
            const res = await response.json();
            console.log("Response from saveURLs API:", res);
            return res
            // console.log(res);
            // const savedUrls = Array.from(res.data.successUrls);
            // const failedUrls = Array.from(res.data.failedUrls);
            // let columns = Array.from(res.data.columns);
        } catch (error) {
            console.error('Error uploading file:', error);
            return {errorMessage: error}
        }  
}


// // Export API functions as ES6 module
// export { checkLoginStatus, fetchDropdownData, fetchAssets, submitDiscoveryData };

// console.log("✅ API module loaded - 4 API functions exported");