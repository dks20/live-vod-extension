/**
 * CSV Export Utility
 * 
 * Handles generation and download of CSV files for failed URL reports
 */

/**
 * Convert array of objects to CSV string
 * @param {Array} data - Array of objects with URL error information
 * @returns {string} CSV formatted string
 */
function convertToCSV(data) {
    if (!data || data.length === 0) {
        return '';
    }

    // Define CSV headers
    const headers = ['Source URL', 'Infringing URL', 'Reason', 'Upload Time'];

    // Create CSV rows
    const rows = data.map(item => {
        const sourceUrl = item['Source URL'] || '';
        const infringingUrl = item['Infringing URL'] || '';
        const reason = item.Reason || '';
        const uploadTime = item.uploadTime || new Date().toLocaleString();

        // Escape quotes and wrap fields in quotes if they contain commas
        const escapeField = (field) => {
            const stringField = String(field);
            if (stringField.includes(',') || stringField.includes('"') || stringField.includes('\n')) {
                return `"${stringField.replace(/"/g, '""')}"`;
            }
            return stringField;
        };

        return [
            escapeField(sourceUrl),
            escapeField(infringingUrl),
            escapeField(reason),
            escapeField(uploadTime)
        ].join(',');
    });

    // Combine headers and rows
    return [headers.join(','), ...rows].join('\n');
}

/**
 * Download CSV file
 * @param {string} csvContent - CSV formatted string
 * @param {string} filename - Name of the file to download
 */
function downloadCSV(csvContent, filename = 'failed_urls_report.csv') {
    // Create blob from CSV content
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });

    // Create download link
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);

    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    link.style.visibility = 'hidden';

    // Append to body, click, and remove
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // Clean up the URL object
    URL.revokeObjectURL(url);
}

/**
 * Generate and download CSV report for failed URLs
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

        // Add upload time to each entry
        const uploadTime = new Date().toLocaleString();
        const dataWithTime = failedUrls.map(item => ({
            ...item,
            uploadTime: uploadTime
        }));

        // Convert to CSV
        const csvContent = convertToCSV(dataWithTime);

        // Generate filename with timestamp
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
        const assetName = metadata.assetName ? `_${metadata.assetName.replace(/[^a-z0-9]/gi, '_')}` : '';
        const filename = `failed_urls_report${assetName}_${timestamp}.csv`;

        // Download the file
        downloadCSV(csvContent, filename);

        console.log(`✅ CSV report downloaded: ${filename}`);
        return true;
    } catch (error) {
        console.error('❌ Failed to generate CSV report:', error);
        return false;
    }
}

/**
 * Create a summary message for the download
 * @param {number} failedCount - Number of failed URLs
 * @param {number} successCount - Number of successful URLs
 * @returns {string} Summary message
 */
export function createDownloadSummary(failedCount, successCount) {
    return `Report downloaded: ❌ ${failedCount} failed URL(s), ✅ ${successCount} successful URL(s)`;
}

export function exportFailedJobsToCSV(failedJobs, callbacks = {}) {
    const { showError, showSuccess } = callbacks;
    if (!failedJobs || failedJobs.length === 0) {
        if (showError) showError("No failed URLs to export.", 2500);
        return;
    }

    // Define CSV headers
    const headers = ["URL", "Reason", "Date/Time", "Client", "Asset"];

    // Convert to CSV rows
    const rows = failedJobs.map(job => {
        // Format stored timestamp (lastUpdated is a Date.now() ms value)
        const dateTime = job.lastUpdated
            ? new Date(job.lastUpdated).toLocaleString()
            : new Date().toLocaleString();

        return [
            `"${job.url || ""}"`,
            `"${job.error || ""}"`,
            `"${dateTime}"`,
            `"${job.client || ""}"`,
            `"${job.asset || ""}"`,
        ].join(",");
    });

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

    if (showSuccess) showSuccess(`Exported ${failedJobs.length} failed URL(s) to CSV.`, 2500);
}
