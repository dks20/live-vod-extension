// js/background/automation.js
// Core automation loop: fetch pending jobs → capture screenshots → upload.

import { captureMidFrameScreenshot, uploadBatch } from './screenshot.js';
import { getNextPendingJobs, deleteJob, updateJob } from '../utils/storage.js';

// ------------------------------------------------------------------
// Runs batch automation until all pending jobs are processed or
// `stopFn()` returns true (user intervention / tab close).
//
// @param platform   'youtube' | 'facebook' | 'instagram'
// @param isRunning  () => boolean  — reads shared automationRunning flag
// @param setRunning (v: boolean) => void — mutates the flag
// @param setTabId   (id: number|null) => void — updates currentAutomationTabId
// ------------------------------------------------------------------
export async function runBatchAutomation(platform = 'youtube', { isRunning, setRunning, setTabId, formData = {} } = {}) {
    if (isRunning?.()) {
        console.warn('⚠️ Automation already running');
        return;
    }

    setRunning?.(true);
    console.log('🚀 Starting continuous batch automation for', platform);

    // Remember the original active tab so we can return to it after each batch
    let startingTab = await chrome.tabs.query({ active: true, currentWindow: true });
    startingTab = startingTab[0]?.id;
    console.log('🚀 Starting tab:', startingTab);


    try {
        while (isRunning?.() ?? true) {
            const jobs = await getNextPendingJobs(platform, 5);
            if (!jobs.length) {
                console.log('✅ All URLs processed. No pending jobs left.');
                break;
            }

            console.log(`📦 Processing new batch of ${jobs.length} jobs (pipeline preload)...`);

            const batchScreenshots = [];
            const screenshotSuccessUrls = [];

            // ── FIX #11 (revised): Pipeline preload ──────────────────────────────────
            // True parallelism (active:false) breaks YouTube because Chrome throttles
            // background tabs and the player never initialises.
            // Instead: pre-open the NEXT tab in background while capturing the current one.
            // When we need it, switch it active → YouTube initialises → capture.
            // Net saving: ~2-3s load time per job (page load overlaps with capture).
            let preloadedTab = null;

            for (let i = 0; i < jobs.length; i++) {
                if (!isRunning?.()) break;
                const job = jobs[i];

                // Kick off pre-warming the NEXT job's tab immediately (don't await yet)
                let nextTabPromise = null;
                if (i + 1 < jobs.length) {
                    nextTabPromise = chrome.tabs.create({ url: jobs[i + 1].url, active: false });
                }

                try {
                    const blob = await captureMidFrameScreenshot(job.url, platform, {
                        setCurrentTabId: setTabId,
                        preloadedTab,   // null on first iteration, pre-warmed on subsequent
                    });
                    if (!blob) throw new Error('Screenshot was null');
                    console.log('✅ Capture succeeded for:', job.url);
                    batchScreenshots.push({ url: job.url, blob });
                    screenshotSuccessUrls.push(job.url);
                } catch (err) {
                    console.error('❌ Capture failed for:', job.url, err);
                    await updateJob(job.url, platform, { status: 'failed', error: 'failed while capturing Screenshot' });
                }

                // Await the pre-warmed tab — it has been loading during the capture above
                preloadedTab = nextTabPromise ? await nextTabPromise : null;
            }


            console.log('Uploading batch of', batchScreenshots.length, 'screenshots...');

            // ── Upload — returns { ok, successUrls, failureDetails } ─────────────────
            let result = await uploadBatch(batchScreenshots, platform, formData);

            if (!result.ok) {
                // Network/server error — retry up to 3 times
                console.warn('Batch upload failed (network/server error). Retrying...');
                for (let attempt = 1; attempt <= 3 && !result.ok; attempt++) {
                    console.log(`Retry attempt ${attempt}/3`);
                    result = await uploadBatch(batchScreenshots, platform, formData);
                }
            }

            if (!result.ok) {
                // All retries exhausted — mark every captured URL as upload-failed
                console.error("All retries failed. Marking jobs as failed.");
                for (const url of screenshotSuccessUrls)
                    await updateJob(url, platform, { status: 'failed', error: 'Upload failed after 3 retries' });
            } else {
                // ── Per-URL cleanup based on server's response ────────────────────────

                // 1. Delete jobs the server accepted successfully
                for (const url of result.successUrls) {
                    console.log(`Deleting accepted job: ${url}`);
                    await deleteJob(url, platform);
                }

                // 2. Mark jobs the server explicitly rejected with the server's reason
                for (const { url, reason } of result.failureDetails) {
                    console.warn(`Server rejected: ${url} — ${reason}`);
                    await updateJob(url, platform, { status: 'failed', error: reason });
                }

                // 3. Any URL the server didn't mention at all — mark as failed generically
                const mentionedUrls = new Set([
                    ...result.successUrls,
                    ...result.failureDetails.map(f => f.url)
                ]);
                for (const url of screenshotSuccessUrls) {
                    if (!mentionedUrls.has(url)) {
                        console.warn(`URL not mentioned in server response: ${url}`);
                        await updateJob(url, platform, { status: 'failed', error: 'No response from server for this URL' });
                    }
                }

                console.log(`Batch done — ${result.successUrls.length} accepted, ${result.failureDetails.length} rejected by server.`);
            }
        }
    } catch (err) {
        console.error('Fatal error in automation:', err);
    } finally {
        setRunning?.(false); // automationRunning = false FIRST
        // NOW switch back to the starting tab — automationRunning is false at this point
        // so onActivated will fire normally and trigger a single clean UI refresh
        if (startingTab) {
            try { await chrome.tabs.update(startingTab, { active: true }); }
            catch (e) { console.warn('Could not return to starting tab:', e); }
        }
        console.log('Automation finished or stopped.');
    }
}
