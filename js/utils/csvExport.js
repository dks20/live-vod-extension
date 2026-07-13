/**
 * CSV Export Utility
 * 
 * Single source of truth for building and downloading CSV files.
 * Two public entry points share the same buildCSV + downloadCSV helpers:
 *   - generateFailedUrlsReport  (sports/social flow — called from api.js)
 *   - exportFailedJobsToCSV     (automation flow — called from popup/capture)
 */

// ── Shared helpers (not exported) ─────────────────────────────────────────────

// Escape a single CSV field per RFC 4180:
// wrap in quotes if it contains comma/quote/newline, and double any embedded quotes.
function escapeCsvField(value) {
    const str = String(value ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

// Build a CSV string from headers + rows (array of arrays).
// Both headers and every cell are passed through escapeCsvField.
function buildCSV(headers, rows) {
    const headerLine = headers.map(escapeCsvField).join(',');
    const rowLines = rows.map(row => row.map(escapeCsvField).join(','));
    return [headerLine, ...rowLines].join('\n');
}

// Create a Blob from CSV text and trigger a browser download.
function downloadCSV(csvContent, filename = 'failed_urls_report.csv') {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Generate and download CSV report for failed URLs (sports/social flow).
 * @param {Array} failedUrls - Array of failed URL objects
 * @param {Object} metadata - Additional metadata (assetName, clientName, etc.)
 * @returns {boolean} Success status
 */
export function generateFailedUrlsReport(failedUrls, metadata = {}) {
    try {
        if (!failedUrls || failedUrls.length === 0) {
            console.warn('No failed URLs to export');
            return false;
        }

        const uploadTime = new Date().toLocaleString();
        const headers = ['Source URL', 'Infringing URL', 'Reason', 'Upload Time'];
        const rows = failedUrls.map(item => [
            item['Source URL'] || '',
            item['Infringing URL'] || '',
            item.Reason || '',
            item.uploadTime || uploadTime
        ]);

        const csvContent = buildCSV(headers, rows);

        // Generate filename with timestamp
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
        const assetName = metadata.assetName ? `_${metadata.assetName.replace(/[^a-z0-9]/gi, '_')}` : '';
        const filename = `failed_urls_report${assetName}_${timestamp}.csv`;

        downloadCSV(csvContent, filename);
        console.log(`✅ CSV report downloaded: ${filename}`);
        return true;
    } catch (error) {
        console.error('❌ Failed to generate CSV report:', error);
        return false;
    }
}

/**
 * Create a summary message for the download.
 */
export function createDownloadSummary(failedCount, successCount) {
    return `Report downloaded: ❌ ${failedCount} failed URL(s), ✅ ${successCount} successful URL(s)`;
}

/**
 * Export failed jobs (from IndexedDB) to CSV (automation flow).
 * Reuses buildCSV + downloadCSV so escaping + download logic stays in one place.
 */
export function exportFailedJobsToCSV(failedJobs, callbacks = {}) {
    const { showError, showSuccess } = callbacks;
    if (!failedJobs || failedJobs.length === 0) {
        if (showError) showError("No failed URLs to export.", 2500);
        return;
    }

    const headers = ["URL", "Reason", "Date/Time", "Client", "Asset"];
    const rows = failedJobs.map(job => {
        const dateTime = job.lastUpdated
            ? new Date(job.lastUpdated).toLocaleString()
            : new Date().toLocaleString();
        return [
            job.url || "",
            job.error || "",
            dateTime,
            job.client || "",
            job.asset || "",
        ];
    });

    const csvContent = buildCSV(headers, rows);
    const filename = `failed_urls_${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.csv`;
    downloadCSV(csvContent, filename);

    if (showSuccess) showSuccess(`Exported ${failedJobs.length} failed URL(s) to CSV.`, 2500);
}
