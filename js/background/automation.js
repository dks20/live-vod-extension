// Batch screenshot automation — fetches pending jobs, captures or reuses screenshots, uploads.

import { captureMidFrameScreenshot, uploadBatch } from './screenshot.js';
import { getNextPendingJobs, deleteJob, updateJob } from '../utils/storage.js';

// Runs the automation loop until all pending jobs are processed or the user interrupts.
//
// @param platform      'youtube' | 'facebook' | 'instagram' | etc.
// @param isRunning     () => boolean       — reads the shared automation flag
// @param setRunning    (v: boolean) => void — writes the flag
// @param setTabId      (id: number) => void  — current automation tab ID
// @param formData      {}                  — metadata (client, asset, audio language, etc.)
// @param screenshotMode 'per-url' | 'one-for-all'
// @param sharedScreenshot  dataURL | null  — pre-captured screenshot for one-for-all mode
export async function runBatchAutomation(platform = 'youtube', { isRunning, setRunning, setTabId, formData = {}, screenshotMode = 'per-url', sharedScreenshot = null } = {}) {
    if (isRunning?.()) {
        console.warn('Automation already running');
        return;
    }

    setRunning?.(true);
    console.log('Batch automation starting for', platform, screenshotMode === 'one-for-all' ? '(shared screenshot mode)' : '(per-URL mode)');

    // Decode the shared screenshot once from base64 to Blob (fetch on data: URLs is blocked in MV3 service workers).
    let sharedBlob = null;
    if (screenshotMode === 'one-for-all' && sharedScreenshot) {
        try {
            const [meta, b64] = sharedScreenshot.split(',');
            const mime = (meta.match(/data:(.*);base64/) || [])[1] || 'image/png';
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            sharedBlob = new Blob([bytes], { type: mime });
            console.log('Shared screenshot decoded:', sharedBlob.size, 'bytes');
        } catch (err) {
            console.error('Failed to decode shared screenshot, falling back to per-URL:', err);
            screenshotMode = 'per-url';
        }
    }

    let startingTab = await chrome.tabs.query({ active: true, currentWindow: true });
    startingTab = startingTab[0]?.id;
    console.log('Starting tab:', startingTab);


    let totalSuccess = 0;
    let totalFailure = 0;

    try {
        while (isRunning?.() ?? true) {
            const jobs = await getNextPendingJobs(platform, 5);
            if (!jobs.length) {
                console.log(' All URLs processed. No pending jobs left.');
                break;
            }

            console.log(`Processing batch of ${jobs.length} jobs...`);

            const batchScreenshots = [];
            const screenshotSuccessUrls = [];

            // Shared-screenshot mode: attach the same blob to every URL without navigating.
            if (screenshotMode === 'one-for-all' && sharedBlob) {
                for (const job of jobs) {
                    if (!isRunning?.()) break;
                    try {
                        batchScreenshots.push({ url: job.url, blob: sharedBlob });
                        screenshotSuccessUrls.push(job.url);
                    } catch (err) {
                        console.error('Attach failed for:', job.url, err);
                        await updateJob(job.url, platform, { status: 'failed', error: 'Failed attaching shared screenshot' });
                    }
                }
            } else {
                // Per-URL mode: preload the next tab in background while capturing the current
                // one. True parallelism (active:false) breaks YouTube because the player
                // never initializes in a background tab. Preloading saves ~2-3s per job.
                let preloadedTab = null;

                for (let i = 0; i < jobs.length; i++) {
                    if (!isRunning?.()) break;
                    const job = jobs[i];

                    // Preload next tab in background while current one captures.
                    let nextTabPromise = null;
                    if (i + 1 < jobs.length) {
                        nextTabPromise = chrome.tabs.create({ url: jobs[i + 1].url, active: false });
                    }

                    try {
                        const blob = await captureMidFrameScreenshot(job.url, platform, {
                            setCurrentTabId: setTabId,
                            preloadedTab,
                        });
                        if (!blob) throw new Error('Screenshot was null');
                        console.log('Capture succeeded:', job.url);
                        batchScreenshots.push({ url: job.url, blob });
                        screenshotSuccessUrls.push(job.url);
                    } catch (err) {
                        console.error('Capture failed:', job.url, err);
                        await updateJob(job.url, platform, { status: 'failed', error: 'Capture failed' });
                    }

                    // The preloaded tab has been loading in background — resolve it now.
                    preloadedTab = nextTabPromise ? await nextTabPromise : null;
                }
            }


            console.log('Uploading batch of', batchScreenshots.length, 'screenshots...');

            let result = await uploadBatch(batchScreenshots, platform, formData);

            if (!result.ok) {
                // Retry up to 3 times on network/server errors.
                console.warn('Batch upload failed, retrying...');
                for (let attempt = 1; attempt <= 3 && !result.ok; attempt++) {
                    console.log(`Retry ${attempt}/3`);
                    result = await uploadBatch(batchScreenshots, platform, formData);
                }
            }

            if (!result.ok) {
                console.error("All retries failed. Marking jobs as failed.");
                await Promise.all(screenshotSuccessUrls.map(url =>
                    updateJob(url, platform, { status: 'failed', error: 'Upload failed after 3 retries' })
                ));
                totalFailure += screenshotSuccessUrls.length;
            } else {
                // Delete jobs the server accepted, mark rejected ones as failed.
                await Promise.all(result.successUrls.map(url => {
                    console.log(`Deleting accepted job: ${url}`);
                    return deleteJob(url, platform);
                }));
                await Promise.all(result.failureDetails.map(({ url, reason }) => {
                    console.warn(`Server rejected: ${url} — ${reason}`);
                    return updateJob(url, platform, { status: 'failed', error: reason });
                }));
                totalSuccess += result.successUrls.length;
                totalFailure += result.failureDetails.length;
                const mentionedUrls = new Set([
                    ...result.successUrls,
                    ...result.failureDetails.map(f => f.url)
                ]);
                await Promise.all(screenshotSuccessUrls.map(url => {
                    if (!mentionedUrls.has(url)) {
                        console.warn(`URL not mentioned in server response: ${url}`);
                        return updateJob(url, platform, { status: 'failed', error: 'No response from server for this URL' });
                    }
                    return Promise.resolve();
                }));
                console.log(`Batch done — ${result.successUrls.length} accepted, ${result.failureDetails.length} rejected by server.`);
            }
        }
    } catch (err) {
        console.error('Fatal error in automation:', err);
    } finally {
        // Free the automation lock first so the tab listeners go back to
        // broadcasting TAB_CHANGED normally (they're paused while running).
        setRunning?.(false);

        // Only switch back to the starting tab if we're not already on it.
        // In shared-screenshot mode we never opened other tabs, so switching
        // back would be a no-op that still fires onActivated -> TAB_CHANGED and
        // causes the popup to hide the form right when AUTOMATION_COMPLETE is
        // trying to show the success toast + cleared URL list.
        try {
            const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (activeTab && activeTab.id !== startingTab) {
                await chrome.tabs.update(startingTab, { active: true });
            }
        } catch (e) { console.warn('Could not return to starting tab:', e); }

        // Tell the popup automation finished so it can show the result toast
        // and refresh the URL list. Popup handles the rest of the cleanup.
        try {
            await chrome.runtime.sendMessage({
                type: 'AUTOMATION_COMPLETE',
                platform,
                successCount: totalSuccess,
                failureCount: totalFailure,
            });
        } catch (_) { /* popup may be closed */ }
        console.log('Automation finished.');
    }
}
