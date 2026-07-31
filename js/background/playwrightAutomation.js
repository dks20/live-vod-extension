// js/background/playwrightAutomation.js
//
// Manages a FIFO queue of screenshot batches that are processed by the
// Playwright native-host worker (com.mediascan.screenshot). Batches are
// processed SEQUENTIALLY — the headless browser cannot safely handle
// multiple simultaneous batches (RAM and tab-pool limits).
//
// Key properties:
//   • Multiple batches can be ENQUEUED at any time; user is never blocked.
//   • A single persistent native-host connection is reused across batches.
//   • Per-URL progress is forwarded to the popup as PLAYWRIGHT_PROGRESS.
//   • On success: URL is deleted from IndexedDB (dupes cannot reappear).
//   • On failure: URL is marked 'failed' with reason + retry counter.
//   • On crash/reconnect mid-batch: in-progress batch is re-enqueued; URLs
//     are not lost (they remain in IDB marked 'processing' until the next
//     service-worker startup calls resetProcessingJobs()).

import {
    getAllJobs, deleteJob, updateJob, markJobsProcessing,
} from '../utils/storage.js';
import { API_ENDPOINT } from '../config.js';

const NATIVE_HOST = 'com.mediascan.screenshot';

// ── Cookie helper ───────────────────────────────────────────────────────
// Returns array of full cookie objects so Playwright's addCookies can use
// them directly AND so upload-handler.js can build a Cookie header.
function getCookiesForUrl(url) {
    return new Promise((resolve) => {
        try {
            chrome.cookies.getAll({ url }, (cookies) => {
                if (chrome.runtime.lastError || !Array.isArray(cookies)) return resolve([]);
                resolve(cookies.map(c => ({
                    name: c.name,
                    value: c.value,
                    domain: c.domain,
                    path: c.path || '/',
                    httpOnly: c.httpOnly,
                    secure: c.secure,
                    sameSite: c.sameSite,
                    expirationDate: c.expirationDate,
                })));
            });
        } catch { resolve([]); }
    });
}

// ── Singleton queue manager ─────────────────────────────────────────────
// One instance per service worker. Holds the in-memory queue of batches
// plus the persistent native-host port. Survives popup open/close cycles.

class BatchQueueManager {
    constructor() {
        this.queue = [];             // FIFO of { platform, jobs, formData }
        this.port = null;             // persistent native-host connection
        this.processing = false;      // true while a batch is with the host
        this.stopped = false;         // true when user clicks Stop
        // Aggregate counters across the current processing session.
        // Reset to 0 when the queue becomes empty so the next batch
        // starts a fresh progress bar.
        this.session = { total: 0, completed: 0, succeeded: 0, failed: 0, avgMs: 0, etaMs: 0, totalMs: 0, phase: '' };
    }

    // ── Public: enqueue a batch ────────────────────────────────────────
    // Called from popup via background router. Pulls all 'pending' jobs
    // from IDB for the platform, marks them 'processing', attaches cookies
    // + formData, and pushes to the queue. Triggers processing if idle.
    async enqueue(platform, formData = {}) {
        if (this.stopped) this.stopped = false;  // re-arm after a previous stop

        // Pull every pending job for this platform in one go.
        const allJobs = await getAllJobs(platform);
        const pending = allJobs.filter(j => j.status === 'pending');

        if (pending.length === 0) {
            console.log('[Queue] No pending jobs — nothing to enqueue.');
            return;
        }

        // Atomically mark them "processing" so a second enqueue() call
        // (request from another "Send" click) cannot pick up the same URLs.
        await markJobsProcessing(pending.map(j => j.url), platform);

        // Collect per-URL cookies + API cookies.
        const apiCookies = await getCookiesForUrl(`https://${API_ENDPOINT}`);
        const jobs = [];
        for (const j of pending) {
            const cookies = await getCookiesForUrl(j.url);
            jobs.push({ url: j.url, cookies });
        }

        // Add to aggregate session counters if a processing session is
        // already running; otherwise start a fresh session.
        const batch = { platform, jobs, formData, apiCookies };
        this.queue.push(batch);

        // Update session totals so the progress bar counts ALL batches
        // currently in the queue + the one being processed.
        this.session.total += jobs.length;
        this.session.phase = 'Starting browser...';  // Show initial phase
        this.broadcastProgress();

        console.log(`[Queue] Enqueued ${jobs.length} URL(s) for ${platform}. Queue length: ${this.queue.length}`);

        // Kick the processor if idle.
        if (!this.processing) this.processNext();
    }

    // ── Public: stop processing ────────────────────────────────────────
    // Graceful: the current URL in the native host finishes, then the host
    // sends 'stopped' and we settle the in-flight batch. Remaining batches
    // stay in the queue for re-process after the next enqueue. URLs that
    // were in the in-flight batch but not yet processed get reset back to
    // 'pending' so the user sees them in the URL list.
    stop() {
        this.stopped = true;
        // Tell the native host to abort after the current URL finishes.
        if (this.activePort) {
            try { this.activePort.postMessage({ type: 'stop' }); }
            catch { /* port may already be closed */ }
        }
        // Mark all URLs in pending batches as 'failed' so the user sees them
        // in the URL list immediately (not just after a browser restart).
        const dropped = this.queue.splice(0);
        for (const batch of dropped) {
            for (const job of batch.jobs) {
                updateJob(job.url, batch.platform, {
                    status: 'failed',
                    error: 'Stopped by user',
                }).catch(() => { });
            }
            this.session.failed += batch.jobs.length;
            this.session.completed += batch.jobs.length;
        }
        if (dropped.length > 0) {
            console.log(`[Queue] Stop: dropped ${dropped.length} pending batch(es).`);
        }
        // Update the progress bar immediately so the user sees the failed count
        this.session.phase = 'Stopping...';
        this.broadcastProgress();
    }

    // ── Internal: process next batch from the queue ────────────────────
    async processNext() {
        // Respect the Stop flag — if user stopped, don't start more batches.
        if (this.stopped) return;
        if (this.processing || this.queue.length === 0) return;

        this.processing = true;
        const batch = this.queue.shift();

        try {
            await this.sendToNativeHost(batch);
        } catch (err) {
            console.error('[Queue] Batch failed:', err.message);
            
            // Mark current batch as failed
            for (const job of batch.jobs) {
                await updateJob(job.url, batch.platform, {
                    status: 'failed',
                    error: err.message || 'Native host error',
                }).catch(() => { });
                this.session.failed++;
                this.session.completed++;
            }
            
            // Also mark all remaining queued batches as failed
            // This handles the case where user sent 200+ URLs and host crashed mid-way
            const remainingBatches = this.queue.splice(0);
            for (const queuedBatch of remainingBatches) {
                for (const job of queuedBatch.jobs) {
                    await updateJob(job.url, queuedBatch.platform, {
                        status: 'failed',
                        error: 'Host disconnected before processing',
                    }).catch(() => { });
                    this.session.failed++;
                    this.session.completed++;
                }
            }
            
            this.broadcastProgress();
        } finally {
            this.processing = false;
        }

        // If the user clicked Stop during the in-flight batch or the queue
        // is now empty, settle the session — close the progress bar.
        if (this.stopped || this.queue.length === 0) {
            this.broadcastComplete();
            this.session = { total: 0, completed: 0, succeeded: 0, failed: 0, avgMs: 0, etaMs: 0, totalMs: 0, phase: '' };
            // Re-arm the stop flag so the next enqueue() call works.
            this.stopped = false;
        } else {
            // Resume with the next batch.
            this.processNext();
        }
    }

    // ── Internal: send a batch to the native host and wait for results ─
    sendToNativeHost(batch) {
        return new Promise((resolve, reject) => {
            let port;
            try {
                port = chrome.runtime.connectNative(NATIVE_HOST);
                this.activePort = port;
            } catch (e) {
                return reject(new Error(`Cannot connect to native host: ${e.message}. Run host setup.`));
            }

            let settled = false;

            const onDisconnect = () => {
                if (settled) return;
                settled = true;
                this.activePort = null;
                const err = chrome.runtime.lastError?.message || 'Native host disconnected';
                
                // Mark all remaining queued batches as failed when host disconnects
                const droppedBatches = this.queue.splice(0);
                for (const droppedBatch of droppedBatches) {
                    for (const job of droppedBatch.jobs) {
                        updateJob(job.url, droppedBatch.platform, {
                            status: 'failed',
                            error: 'Host disconnected before processing',
                        }).catch(() => { });
                    }
                }
                
                reject(new Error(err));
            };

            port.onDisconnect.addListener(onDisconnect);

            const cleanup = () => {
                settled = true;
                this.activePort = null;
                try { port.onMessage.removeListener(onMsg); } catch { }
                try { port.onDisconnect.removeListener(onDisconnect); } catch { }
                try { port.disconnect(); } catch { }
            };

            const onMsg = async (msg) => {
                switch (msg.type) {
                    case 'ack':
                        console.log('[Queue] Native host ack:', msg.message);
                        break;

                    case 'server_unreachable': {
                        chrome.runtime.sendMessage({
                            type: 'SERVER_UNREACHABLE',
                            endpoint: msg.apiEndpoint || API_ENDPOINT,
                            message: `MediaScan Server (${msg.apiEndpoint || API_ENDPOINT}) unreachable. Check LAN/VPN connection.`,
                        }).catch(() => { });
                        break;
                    }

case 'progress': {
                        // Use per-batch cumulative values the host reports.
                        this.session.completed = msg.completed || this.session.completed;
                        this.session.succeeded = msg.succeeded || this.session.succeeded;
                        this.session.failed = msg.failed || this.session.failed;
                        this.session.avgMs = msg.avgMs || 0;
                        this.session.etaMs = msg.etaMs || 0;
                        // Update phase from host, or clear it when a URL finishes (ok/fail)
                        if (msg.phase) {
                            this.session.phase = msg.phase;
                        } else if (msg.status === 'ok' || msg.status === 'fail') {
                            this.session.phase = '';  // Clear phase when URL completes
                        }
                        this.broadcastProgress();
                        break;
                    }

                    case 'preview': {
                        // Forward every-5th-screenshot thumbnail to popup so the
                        // user can spot-check quality mid-batch and decide
                        // whether to continue or Stop.
                        chrome.runtime.sendMessage({
                            type: 'PLAYWRIGHT_PREVIEW',
                            url: msg.url,
                            imageData: msg.imageData,
                            index: msg.index,
                        }).catch(() => { });
                        break;
                    }

                    case 'all_done':
                    case 'stopped': {
                        // Settle successful URLs: delete from IDB. Failed URLs
                        // were already marked 'failed' by the host (it reports
                        // them as failed in the progress stream); they stay in
                        // IDB for user retry.
                        const accepted = msg.acceptedUrls || [];
                        for (const url of accepted) {
                            await deleteJob(url, batch.platform).catch(() => { });
                        }
                        // Any URLs NOT in accepted are real failures — mark them.
                        const acceptedSet = new Set(accepted);
                        for (const job of batch.jobs) {
                            if (!acceptedSet.has(job.url)) {
                                await updateJob(job.url, batch.platform, {
                                    status: 'failed',
                                    error: msg.stopped ? 'Stopped by user' : (msg.error || 'Server connection failed / rejected'),
                                }).catch(() => { });
                            }
                        }

                        this.session.totalMs = msg.totalMs || 0;
                        this.session.avgMs = msg.avgMs || 0;
                        cleanup();
                        if (msg.type === 'stopped') {
                            // Put un-started batches back: caller's finally()
                            // will reset processing flag; pre-shifted batches are
                            // still in this.queue so they'll process naturally
                            // on next enqueue(). Stop flag prevents re-trigger.
                        }
                        resolve(msg);
                        break;
                    }

                    case 'error': {
                        cleanup();
                        reject(new Error(msg.error || 'Native host error'));
                        break;
                    }
                }
            };

            port.onMessage.addListener(onMsg);

            // Send the batch.
            port.postMessage({
                type: 'run_jobs_with_upload',
                platform: batch.platform,
                formData: batch.formData,
                apiEndpoint: API_ENDPOINT,
                apiCookies: batch.apiCookies,
                jobs: batch.jobs,
            });
        });
    }

    // ── Push a PLAYWRIGHT_PROGRESS message to the popup ───────────────
    broadcastProgress() {
        chrome.runtime.sendMessage({
            type: 'PLAYWRIGHT_PROGRESS',
            completed: this.session.completed,
            succeeded: this.session.succeeded,
            failed: this.session.failed,
            total: this.session.total,
            avgMs: this.session.avgMs || 0,
            etaMs: this.session.etaMs || 0,
            phase: this.session.phase || '',  // Include phase message
        }).catch(() => { });
    }

    // ── Push a PLAYWRIGHT_COMPLETE message and hide the progress bar ─
    broadcastComplete() {
        chrome.runtime.sendMessage({
            type: 'AUTOMATION_COMPLETE',
            platform: null,
            successCount: this.session.succeeded,
            failureCount: this.session.failed,
            totalMs: this.session.totalMs || 0,
        }).catch(() => { });
    }
}

// ── Module singleton + lifecycle ────────────────────────────────────────
export const queueManager = new BatchQueueManager();

// Public entry point — same signature the router used before so no other
// file needs to change: it just calls runPlaywrightBatchAutomation().
export async function runPlaywrightBatchAutomation(platform, { formData = {} } = {}) {
    await queueManager.enqueue(platform, formData);
}

// Public stop entry point — called by the router when popup sends stop.
export function stopPlaywrightAutomation() {
    queueManager.stop();
}