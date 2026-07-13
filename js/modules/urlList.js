// ============================================================
// urlList.js — Social URL list rendering and counter bar.
//
// Split out from dom.js (which was 763 lines covering layout +
// URL list + DDL + form clearing — three unrelated concerns).
//
// Exports:
//   - populateSocialUrlList  — draws the URL list + calls counters
//   - updateUrlCounts        — "Total / Checked / Pending / Failed" bar
//   - toggleMediaScanButton  — show/hide "Send to Mediascan" button
// ============================================================

import { ELEMENT_IDS } from '../config.js';
import { getCurrentPlatform } from '../state.js';
import { elements } from './dom.js';
import {
    displayErrorMessage as showError,
    displaySuccessMessage as showSuccess
} from '../utils/ui.js';
import { exportFailedJobsToCSV } from '../utils/csvExport.js';
import { deleteJob, getAllJobs } from '../utils/storage.js';


// ============================================================
// SUBMIT BUTTON VISIBILITY
// The "Send to Mediascan" button should only appear once every
// URL in the list has been checked — not before.
// ============================================================

export function toggleMediaScanButton(total, checked) {
    const btn = document.getElementById(ELEMENT_IDS.SEND_TO_MEDIASCAN);
    if (!btn) {
        console.warn('⚠️ toggleMediaScanButton: submit button not found');
        return;
    }

    // Only show when all URLs are verified
    btn.style.display = (total > 0 && total === checked) ? 'block' : 'none';
    btn.textContent = "Send to Mediascan";
}


// ============================================================
// URL COUNTER BAR
// Shows "Total / Checked / Pending / Failed" above the URL list.
// Clicking "Failed" exports those jobs to CSV and removes them.
// ============================================================

export function updateUrlCounts(total, pending, checked, failed, callbacks = {}) {
    // Create the counter bar if it doesn't exist yet
    let bar = document.getElementById("urlCountBox");
    if (!bar) {
        bar = document.createElement("div");
        bar.id = "urlCountBox";
        // Insert it just above the URL list
        if (elements.socialUrlList?.parentNode) {
            elements.socialUrlList.parentNode.insertBefore(bar, elements.socialUrlList);
        } else {
            console.warn('⚠️ updateUrlCounts: socialUrlList not found');
        }
    }
    // Make the bar a flex row: stats on the left, "Clear All" on the right
    bar.style.cssText = `
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
        font-size: 13px;
        font-weight: 650;
        color: #ffffff;
    `;

    // Stats text (left side) — "Failed" becomes a clickable link when > 0
    const statsHtml = `
        Total: ${total} |
        Checked: <span style="color:#28a745;">${checked}</span> |
        Pending: <span style="color:#ffc107;">${pending}</span> |
        Failed: ${failed > 0
            ? `<span id="failedCount" style="color:#c30010; cursor:pointer; text-decoration:underline;">${failed}</span>`
            : `<span style="color:#c30010;">${failed}</span>`
        }
    `;

    // "Clear All" button (right side) — wired up in popup.js via clearAllUrlsBtn id
    const clearBtnHtml = total > 0
        ? `<button id="clearAllUrlsBtn" title="Delete all URLs for this platform"
               style="margin-left:8px; padding:2px 7px; font-size:11px; font-weight:600;
                      background:#c30010; color:#fff; border:none; border-radius:4px;
                      cursor:pointer; white-space:nowrap;">
               🗑 Clear All
           </button>`
        : '';

    bar.innerHTML = `<span>${statsHtml}</span>${clearBtnHtml}`;

    // Wire up the click handler on the Failed count
    if (failed > 0) {
        document.getElementById("failedCount")?.addEventListener("click", async () => {
            await _handleFailedJobsClick(total, pending, checked, callbacks);
        });
    }
}

// Handles exporting + removing failed jobs when the user clicks "Failed"
async function _handleFailedJobsClick(total, pending, checked, callbacks) {
    try {
        const { allJobs = [], exportFailedJobsToCSV, deleteJob, getCurrentPlatform, showError } = callbacks;
        const platform = getCurrentPlatform?.() || 'vod';
        const failedJobs = allJobs.filter(job => job.status === "failed");

        if (!failedJobs.length) {
            showError?.("No failed URLs found.", 2000);
            return;
        }

        // Download failed jobs as a CSV file
        exportFailedJobsToCSV?.(failedJobs, callbacks);

        // Remove each failed job from the database
        for (const job of failedJobs) {
            console.log("🗑️ Removing failed job:", job.url);
            await deleteJob?.(job.url, platform);
        }

        // Refresh the counter to show 0 failed
        updateUrlCounts(total, pending, checked, 0, callbacks);
    } catch (err) {
        console.error("❌ Error processing failed jobs:", err);
        callbacks.showError?.("Couldn't load failed URLs.", 2000);
    }
}


// ============================================================
// URL LIST RENDERER
// Draws the list of saved URLs (pending only) inside the popup.
// Also updates the counter bar and submit button state.
// ============================================================

export async function populateSocialUrlList(urls = [], platform = "youtube") {
    const box = elements.socialUrlList;
    box.innerHTML = "";
    document.getElementById('url-capture-section').style.display = "none";

    // Bundle everything the counter bar's callbacks need
    const counterCallbacks = {
        allJobs: urls,
        exportFailedJobsToCSV,
        deleteJob,
        getCurrentPlatform,
        showError,
        showSuccess
    };

    // Nothing saved yet
    if (!urls.length) {
        box.innerHTML = `<p style="padding:8px;text-align:center;color:#666666;">No URLs saved yet.</p>`;
        updateUrlCounts(0, 0, 0, 0, counterCallbacks);
        return;
    }

    // Count each status type
    let pendingCount = 0, checkedCount = 0, failedCount = 0;
    urls.forEach(item => {
        if (item.status === "pending") pendingCount++;
        if (item.checked) checkedCount++;
        if (item.status === "failed") failedCount++;
    });

    const total = urls.length;
    const pendingUrls = urls.filter(item => item.status === "pending");

    // All done — nothing left to show
    if (!pendingUrls.length) {
        box.innerHTML = `<p style="padding:8px;text-align:center;color:#777;">No pending URLs.</p>`;
        updateUrlCounts(total, pendingCount, checkedCount, failedCount, counterCallbacks);
        return;
    }

    // Small spacer at the top of the list
    const spacer = document.createElement("div");
    spacer.innerHTML = "<br>";
    spacer.style.minHeight = "10px";
    spacer.contentEditable = true;
    box.appendChild(spacer);

    // Render one row per pending URL
    pendingUrls.forEach(item => {
        const row = _buildUrlRow(item, platform);
        box.appendChild(row);
    });

    // Allow right-click on the box to focus it (for keyboard shortcuts)
    box.addEventListener("contextmenu", (e) => {
        if (e.target === box || e.target === spacer) box.focus();
    });

    updateUrlCounts(total, pendingCount, checkedCount, failedCount, counterCallbacks);
    toggleMediaScanButton(total, checkedCount);
}

// Builds a single URL row with a link, "New" tag, and delete button
function _buildUrlRow(item, platform) {
    const { url, status, checked } = item;

    const row = document.createElement("div");
    row.style.cssText = `
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 6px 8px;
        border-bottom: 1px solid #eee;
        font-size: 12px;
    `;

    // Clickable URL — truncated if too long, opens in new tab
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.title = url;
    link.rel = "noopener noreferrer";
    link.textContent = url.length > 60 ? url.slice(0, 60) + "..." : url;
    link.style.cssText = `color: #007bff; text-decoration: none; flex: 1; word-break: break-all; cursor: pointer;`;
    link.addEventListener("click", (e) => { e.preventDefault(); chrome.tabs.create({ url }); });

    // Status area (holds the "New" badge)
    const statusArea = document.createElement("div");
    statusArea.style.cssText = "display: flex; align-items: center; gap: 4px;";

    // "New" badge for fresh, unchecked URLs
    if (status === "pending" && !checked) {
        const badge = document.createElement("span");
        badge.textContent = "New";
        badge.style.cssText = `
            background: #007bff; color: white; padding: 1px 4px; margin-right: 5px;
            border-radius: 3px; font-size: 10px; font-weight: 700; border: 1px solid #000;
        `;
        statusArea.appendChild(badge);
    }

    // Delete button — asks for confirmation, then removes from DB and re-renders
    const delBtn = document.createElement("button");
    delBtn.textContent = "X";
    delBtn.style.cssText = `
        width: 17px; height: 17px; background-color: #000; border: none; color: #fff;
        font-size: 9px; font-weight: 650; padding: 0px 4px; border-radius: 50px; cursor: default;
    `;
    delBtn.onmouseover = () => (delBtn.style.transform = "scale(1.2)");
    delBtn.onmouseout = () => (delBtn.style.transform = "scale(1)");
    delBtn.onclick = async () => {
        if (!confirm("Delete this URL?")) return;
        try {
            await deleteJob(url, platform);
            const updated = await getAllJobs(platform);
            populateSocialUrlList(updated, platform);
        } catch (err) {
            console.error("❌ Error deleting job:", err);
            alert("Failed to delete. Check console for details.");
        }
    };

    row.append(link, statusArea, delBtn);
    return row;
}