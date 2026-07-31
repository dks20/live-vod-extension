// api.js — Backend communication: auth, dropdown data, asset fetch, discovery submit, URL validation.

import { convertBase64ToBlob, updateJob } from './js/utils/storage.js';
import { API_ENDPOINT } from './js/config.js';
import { isSocialPlatform, isMarketplacePlatform } from './js/platforms.js';
import { generateFailedUrlsReport, createDownloadSummary } from './js/utils/csvExport.js';
import { appendObjectToFormData } from './js/modules/form.js';

// POST/GET helper: build the full URL and unwrap the JSON response.
const url = (path) => `https://${API_ENDPOINT}${path}`;

// Check if the user is logged in. Returns { success, userId?, message? }.
// Relies on cookies sent via credentials:"include" for session validation.
export async function checkLoginStatus() {
  try {
    const response = await fetch(url('/api/checkLoggedIn/status'), {
      method: 'GET',
      credentials: 'include',
    });
    const result = await response.json();
    console.log('login result', result)

    if (result.message === 'User Logged In!') {
      return { 
        success: true, 
        userId: result.data.userId, 
        userName: result.data.user || result.data.username || '', 
        message: result.message 
      };
    }
    return { success: false, message: 'User not logged in' };
  } catch (error) {
    console.error('Login check failed:', error);
    return { success: false, error: error.message };
  }
}

// Fetch all dropdown options (clients, channels, countries, search engines,
// infringement types, languages). Backfills missing fields with empty arrays
// so the UI doesn't crash on partial server responses.
export async function fetchDropdownData() {
  try {
    const response = await fetch(url('/api/discovery/dropdowns'));
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);

    const data = await response.json();
    const requiredFields = ['clients', 'channels', 'countries', 'searchengines', 'infringementtypes', 'languages'];
    requiredFields.forEach(field => {
      if (!data[field] || !Array.isArray(data[field])) {
        console.warn(`Missing ${field} data — backfilling with []`);
        data[field] = [];
      }
    });

    return { success: true, data };
  } catch (error) {
    console.error('Failed to fetch dropdown data:', error);
    return {
      success: false,
      error: error.message,
      // Empty structure so downstream UI can boot even if the API is down.
      data: { clients: [], channels: [], countries: [], searchengines: [], infringementtypes: [], languages: [] }
    };
  }
}

// Fetch assets (titles) for a specific client ID.
export async function fetchAssets(clientId) {
  try {
    const form = new FormData();
    form.append('client_id', clientId);

    const response = await fetch(url('/api/discovery/assets'), { method: 'POST', body: form });
    const result = await response.json();
    const assets = result.assets || [];

    return { success: true, data: assets };
  } catch (error) {
    console.error('Failed to fetch assets:', error);
    return { success: false, data: [], error: error.message };
  }
}

// Submit discovery data with one screenshot. Behaviour depends on platform:
//  - Social/Marketplace: POST /api/saveURLs/{platform}
//      - Returns successUrls / failedURLs; partial success is a real outcome
//      - If failedURLs > 2 we generate a CSV report and download it
//      - Otherwise (<=2 failures) we show the errors inline
//  - Sports: POST /api/discovery/save with full formData + screenshot
//      - Otherwise (sports) we show a summary and download a CSV report
//      - Or for ≤2 failures, show them in the popup directly
export async function submitDiscoveryData(formData, screenshotBase64, currentPlatform) {
  try {
    // Convert the screenshot to a compressed JPEG blob before sending.
    const blob = await convertBase64ToBlob(screenshotBase64, 'image/jpeg', 0.6);
    const screenshotFile = new File([blob], 'screenshot.png', { type: 'image/png' });

    const submitData = new FormData();
    submitData.append('screenshot', screenshotFile);
    appendObjectToFormData(submitData, formData);

    if (isSocialPlatform(currentPlatform) || isMarketplacePlatform(currentPlatform)) {
      // meta-ads uses its own endpoint; other marketplaces map to the shared
      // 'marketplace' endpoint; non-marketplace social platforms use their own name.
      const endpointPlatform = currentPlatform === 'meta-ads'
        ? 'meta-ads'
        : isMarketplacePlatform(currentPlatform) ? 'marketplace' : currentPlatform;

      const response = await fetch(url(`/api/saveURLs/${endpointPlatform}`), {
        method: 'POST', body: submitData,
      });
      const result = await response.json();

      if (response.ok && result.data.successUrls?.length > 0) {
        return { success: true };
      }
      if (response.ok && result.data.failedURLs?.length > 0) {
        return { success: false, error: 'URL already exists', errorMessages: 'URL already exists' };
      }
      return { success: false, error: 'Failed to submit data' };
    }

    // Sports path.
    const response = await fetch(url('/api/discovery/save'), { method: 'POST', body: submitData });
    const result = await response.json();

    if (!response.ok) {
      return { success: false, error: result.error || 'Failed to submit data' };
    }

    // All URLs rejected by the server.
    if (result.numberOfURLsAdded === 0) {
      const reason = (result.urLsNotInserted && result.urLsNotInserted[0]?.Reason) || 'Unknown reason';
      return { success: false, error: `No urls added because ${reason}` };
    }

    // Partial success: some URLs added, some rejected.
    if (result.urLsNotInserted?.length > 0) {
      const failedCount = result.urLsNotInserted.length;

      if (failedCount > 2) {
        // Too many failures — generate a CSV report so the user can review them offline.
        const metadata = {
          assetName: result.assetName || 'unknown',
          clientName: result.clientName || 'unknown',
        };
        generateFailedUrlsReport(result.urLsNotInserted, metadata);
        return {
          success: true,
          partialSuccess: true,
          message: createDownloadSummary(failedCount, result.numberOfURLsAdded),
        };
      }

      // Small failure count — surface the errors in the popup directly.
      const formattedErrors = result.urLsNotInserted.map(item => {
        const sourceUrl = item['Source URL'] || 'Unknown URL';
        const reason = item.Reason || 'Unknown reason';
        return `${sourceUrl} - ${reason}`;
      });
      formattedErrors.push(`Successfully added: ${result.numberOfURLsAdded} URLs`);

      return { success: true, partialSuccess: true, errorMessages: formattedErrors };
    }

    return { success: true };
  } catch (error) {
    console.error('Submission failed:', error);
    return { success: false, error: error.message };
  }
}

// Send unchecked URLs to the backend for Phase 1 validation. Updates each
// accepted URL's IndexedDB job (checked=true) and each rejected one (status=failed)
// in parallel — independent so Promise.all is safe.
export async function validateURLs(formData, platform) {
  const submitData = new FormData();
  appendObjectToFormData(submitData, formData);

  try {
    const response = await fetch(url(`/api/saveURLs/${platform}`), {
      method: 'POST', body: submitData,
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Server error: ${response.status} - ${text}`);
    }

    const res = await response.json();
    const { failedURLs = [], successUrls = [] } = res.data;

    // Mark accepted URLs as checked in IndexedDB.
    await Promise.all(successUrls.map(async (item) => {
      const rawUrl = item.sourceURL || item.videoURL || item.videoUrl || item.url || item.tiktokUrl || item.source_url_link || '';
      if (!rawUrl) {
        console.warn('Missing source URL in success item:', item);
        return;
      }
      await updateJob(rawUrl, platform, { checked: true, error: null });
    }));

    // Mark rejected URLs as failed in IndexedDB with the server's reason.
    await Promise.all(failedURLs.map(async (item) => {
      const failedSourceUrl = item['Source URL'] || item.sourceURL || '';
      if (!failedSourceUrl) {
        console.warn('Missing Source URL in failed item:', item);
        return;
      }
      await updateJob(failedSourceUrl, platform, {
        status: 'failed', checked: true, error: item.Reason || 'Unknown error',
      });
    }));

    return {
      success: true,
      message: 'All URLs processed successfully',
      data: { successUrls, failedURLs },
    };
  } catch (error) {
    console.error('Error uploading URLs:', error);
    return { success: false, message: error.message, error };
  }
}