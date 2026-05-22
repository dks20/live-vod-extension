// js/background/screenshot.js
// Screenshot capture pipeline: tab loading + mid-frame extraction + upload.
// Imports shared mutable state via setters to avoid circular deps.

import { embedTextOnImage } from '../utils/imageUtils.js';
import { API_ENDPOINT } from '../config.js';

// ------------------------------------------------------------------
// ✅ FIX #8: Pure async function — errors propagate correctly to caller.
// Old impl used `new Promise(async (resolve) => {...})` which silently
// swallowed any thrown errors inside the executor.
// ------------------------------------------------------------------
export async function waitForTabLoad(tabId, platform) {
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    console.log(`⏳ Waiting for tab ${tabId} to load...`);

    // Fast path — tab may already be complete
    try {
        const tab = await chrome.tabs.get(tabId);
        if (tab?.status === 'complete') {
            console.log(`✅ Tab ${tabId} was already loaded.`);
            if (platform === 'youtube') await sleep(500);
            return;
        }
    } catch (err) {
        console.warn('⚠️ Could not check tab status:', err);
    }

    // Wait for onUpdated event with a 10s safety timeout
    await new Promise((resolve) => {
        const listener = (updatedTabId, info) => {
            if (updatedTabId === tabId && info.status === 'complete') {
                chrome.tabs.onUpdated.removeListener(listener);
                console.log(`✅ Tab ${tabId} finished loading.`);
                resolve();
            }
        };
        chrome.tabs.onUpdated.addListener(listener);

        setTimeout(() => {
            chrome.tabs.onUpdated.removeListener(listener);
            console.warn(`⚠️ Tab ${tabId} load TIMED OUT after 10s — proceeding anyway.`);
            resolve(); // force-proceed; tab may still be usable
        }, 10000);
    });

    if (platform === 'youtube') await sleep(500);
}

// ------------------------------------------------------------------
// Opens a new tab, waits for load, captures a mid-frame screenshot.
// YouTube: canvas frame extraction with seeked timeout + metadata.
// IG/FB: captureVisibleTab after DOM settle.
// Returns a Blob or null on failure/unknown platform.
// ------------------------------------------------------------------
export async function captureMidFrameScreenshot(sourceUrl, platform, { setCurrentTabId, preloadedTab } = {}) {
    // Pipeline preload: if the automation loop pre-warmed a tab in background,
    // reuse it (its HTML is already loaded). Otherwise open a fresh one.
    // Either way, switch to active NOW — YouTube's player won't initialise
    // until the tab is visible (background tabs are throttled by Chrome).
    const tab = preloadedTab ?? await chrome.tabs.create({ url: sourceUrl, active: true });
    const tabId = tab.id;
    setCurrentTabId?.(tabId);

    // Make the tab active (no-op if it was already opened with active:true)
    await chrome.tabs.update(tabId, { active: true });
    await waitForTabLoad(tabId, platform);

    // ── YouTube ────────────────────────────────────────────────────────
    if (platform === 'youtube') {
        console.log('🎬 Capturing mid-frame screenshot for YouTube video:', sourceUrl);
        try {
            const frameResult = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: async () => {
                    const wait = (ms) => new Promise(r => setTimeout(r, ms));

                    // ── 1. Find video element ──────────────────────────────────────────
                    // Faster poll: 150ms intervals (was 350ms) → max 4.5s (was 7s)
                    let video;
                    for (let i = 0; i < 30; i++) {
                        video = document.querySelector('video.html5-main-video');
                        if (video && video.readyState >= 2 && video.duration) break;
                        await wait(150);
                    }
                    if (!video) throw new Error('No video element found');

                    // ── 2. Play if not already playing ────────────────────────────────
                    // YouTube autoplays — check first to avoid redundant play() call.
                    video.muted = true;
                    if (video.paused) {
                        await video.play().catch(() => {
                            document.querySelector('.ytp-play-button')?.click();
                        });
                        // Wait up to 3s for the 'playing' event (real GPU frames started)
                        if (video.paused) {
                            await Promise.race([
                                new Promise(res => video.addEventListener('playing', res, { once: true })),
                                wait(3000),
                            ]);
                        }
                    }

                    // ── 3. Wait for a real decoded frame ──────────────────────────────
                    for (let i = 0; i < 20; i++) {
                        if (video.readyState >= 3 && !video.seeking) break;
                        await wait(100);
                    }

                    // ── 4. Seek to mid-frame WHILE playing ────────────────────────────
                    // Seeking while the decoder is already active is faster than:
                    //   pause → seek → wait for seeked → wait for readyState
                    // The 'seeked' event fires quicker because the decoder pipeline is hot.
                    video.currentTime = video.duration / 2;

                    // Wait for seeked — 3s timeout (was 5s)
                    await Promise.race([
                        new Promise(res => video.addEventListener('seeked', res, { once: true })),
                        wait(3000),
                    ]);

                    // Post-seek: wait for buffer at new position — max 1s (was 2s)
                    // readyState >= 2 is sufficient here (we proved decode works in step 3)
                    for (let i = 0; i < 10; i++) {
                        if (video.readyState >= 2 && !video.seeking) break;
                        await wait(100);
                    }
                    await wait(50); // compositor settle

                    // ── 5. Pause and freeze at the mid-frame ──────────────────────────
                    video.pause();

                    // ── 6. Read metadata synchronously (DOM query = ~0ms, already loaded) ──
                    let titleText = 'Unknown Title';
                    let channelText = 'Unknown Channel';

                    // Shorts load DOM elements lazily asynchronously even after the video starts playing
                    // Wait up to 3s for the React-style custom elements to inject into the page
                    for (let i = 0; i < 20; i++) {
                        titleText = (
                            document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim() ||
                            document.querySelector('h1.ytd-watch-metadata')?.innerText?.trim() ||
                            document.title?.replace(' - YouTube', '').trim() ||
                            'Unknown Title'
                        );

                        channelText = (
                            document.querySelector('#upload-info #text a')?.textContent?.trim() ||
                            document.querySelector('ytd-channel-name a')?.textContent?.trim() ||
                            document.querySelector('ytd-reel-video-renderer[is-active] yt-reel-channel-bar-view-model span a')?.textContent?.trim() ||
                            document.querySelector('yt-reel-channel-bar-view-model span a')?.textContent?.trim() ||
                            document.querySelector('ytd-reel-channel-bar-renderer yt-formatted-string#text')?.textContent?.trim() ||
                            document.querySelector('ytd-reel-channel-bar-renderer .yt-core-attributed-string')?.textContent?.trim() ||
                            'Unknown Channel'
                        );

                        if (channelText !== 'Unknown Channel' && titleText !== 'Unknown Title' && titleText !== 'YouTube') break;
                        await wait(150);
                    }

                    // ── 7. Canvas capture ─────────────────────────────────────────────
                    const isShorts = window.location.pathname.includes('/shorts/') || video.videoHeight > video.videoWidth;
                    const minWidth = isShorts ? 1080 : 1280;
                    const videoW = video.videoWidth || minWidth;
                    const videoH = video.videoHeight || 720;

                    const canvasW = Math.max(videoW, minWidth);

                    const canvas = document.createElement('canvas');
                    const tempCtx = canvas.getContext('2d');
                    tempCtx.font = 'bold 28px Roboto, Arial, sans-serif';

                    const words = titleText.split(' ');
                    const titleLines = [];
                    let currentLine = '';
                    const maxTextWidth = canvasW - 60;

                    for (let n = 0; n < words.length; n++) {
                        const testLine = currentLine + words[n] + ' ';
                        const metrics = tempCtx.measureText(testLine);
                        if (metrics.width > maxTextWidth && n > 0) {
                            titleLines.push(currentLine.trim());
                            currentLine = words[n] + ' ';
                        } else {
                            currentLine = testLine;
                        }
                    }
                    titleLines.push(currentLine.trim());

                    const textStartY = videoH + 45;
                    const titleHeight = titleLines.length * 35;
                    canvas.width = canvasW;
                    canvas.height = textStartY + titleHeight + 60;
                    const ctx = canvas.getContext('2d');

                    ctx.fillStyle = '#0f0f0f';
                    ctx.fillRect(0, 0, canvas.width, canvas.height);

                    const drawX = (canvas.width - videoW) / 2;
                    ctx.drawImage(video, drawX, 0, videoW, videoH);

                    // ── 8. Blank-frame guard (5 sample points) ────────────────────────
                    const isBlank = [
                        [0.25, 0.25], [0.75, 0.25], [0.5, 0.5], [0.25, 0.75], [0.75, 0.75]
                    ].every(([px, py]) => {
                        const d = ctx.getImageData(drawX + videoW * px, videoH * py, 1, 1).data;
                        return d[0] < 15 && d[1] < 15 && d[2] < 15;
                    });
                    if (isBlank) {
                        console.warn('⚠️ Frame is blank — falling back to captureVisibleTab');
                        return null;
                    }

                    // ── 9. Draw text overlay ──────────────────────────────────────────
                    ctx.textAlign = 'left';
                    ctx.font = 'bold 28px Roboto, Arial, sans-serif';
                    ctx.fillStyle = '#ffffff';

                    let currY = textStartY;
                    titleLines.forEach(line => {
                        ctx.fillText(line, 30, currY);
                        currY += 35;
                    });

                    ctx.font = 'normal 22px Roboto, Arial, sans-serif';
                    ctx.fillStyle = '#aaaaaa';
                    ctx.fillText('Channel: ' + channelText, 30, currY + 15);

                    return canvas.toDataURL('image/jpeg', 0.8);
                },

            });

            const frameDataUrl = frameResult[0]?.result;
            let overlayBlob;

            if (frameDataUrl) {
                console.log('✅ Canvas frame extracted successfully, embedding overlay...');
                overlayBlob = await embedTextOnImage(frameDataUrl, sourceUrl);
            } else {
                // captureVisibleTab requires an ACTIVE tab — switch this tab to active for the capture,
                // then Chrome will automatically restore focus after we close the tab.
                console.warn('⚠️ Canvas fallback triggered — switching tab to active for captureVisibleTab()');
                await chrome.tabs.update(tabId, { active: true });
                const fallback = await chrome.tabs.captureVisibleTab(null, { format: 'png', quality: 100 });
                overlayBlob = await embedTextOnImage(fallback, sourceUrl);
            }

            return overlayBlob;

        } catch (error) {
            console.error('❌ Failed to capture mid-frame screenshot:', error);
            return null;
        } finally {
            setCurrentTabId?.(null);
            await chrome.tabs.remove(tabId);
        }
    }

    // ── Dailymotion (Official API Ad-Skipper) ─────────────────────────
    // KEY FINDINGS from live browser analysis:
    // 1. Video is in cross-origin iframe — cannot manipulate it directly
    // 2. player.seek() is silently ignored during ad playback
    // 3. ONLY working approach: poll adIsPlaying=false, THEN seek real video
    // 4. world:'MAIN' is required so executeScript can see window.dailymotion
    // 5. captureVisibleTab must be called with the DM tab forced-active first
    if (platform === 'dailymotion') {
        console.log(`🎬 [DM] Starting simple capture for:`, sourceUrl);
        try {
            const sleep = (ms) => new Promise(r => setTimeout(r, ms));

            // Force tab active for reliable playback and capture
            await chrome.tabs.update(tab.id, { active: true });
            await sleep(300);

            // Execute a simple script to find the player, seek to middle, and wait a moment
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                world: 'MAIN', // Required to see window.dailymotion
                func: async () => {
                    const delay = (ms) => new Promise(r => setTimeout(r, ms));

                    let player = null;
                    // Wait up to 15s for DM player to initialize
                    for (let i = 0; i < 60; i++) {
                        try {
                            if (window.dailymotion?.getAllPlayers) {
                                const list = window.dailymotion.getAllPlayers();
                                if (list.length > 0) { player = await list[0]; break; }
                            }
                        } catch (e) { }
                        await delay(250);
                    }

                    if (!player) return 'No Player Found';

                    // Start playback
                    try { await player.play(); } catch (e) { }

                    // Wait for the video to ACTUALLY start playing, then seek to middle.
                    // (Dailymotion silently ignores player.seek() if videoTime is still 0)
                    let seekTarget = 0;
                    for (let i = 0; i < 40; i++) {
                        try {
                            const s = await player.getState();
                            if (s.videoDuration > 0 && s.videoTime > 0) {
                                seekTarget = s.videoDuration / 2;
                                await player.seek(seekTarget);
                                break; // Seek issued — move on to confirmation loop
                            }
                        } catch (e) { }
                        await delay(250);
                    }

                    if (seekTarget === 0) return 'Timeout: video never started playing';

                    // ── Post-seek confirmation ──────────────────────────────────────────
                    // Poll for up to 3s (12 × 250ms) to confirm videoTime reached the target.
                    // If confirmed early → only wait 1.5s extra for frame to render.
                    // If not confirmed in 3s → just take the screenshot anyway (balanced fallback).
                    for (let i = 0; i < 12; i++) {
                        try {
                            const s = await player.getState();
                            if (Math.abs(s.videoTime - seekTarget) < 3) {
                                await delay(1500); // Frame render buffer
                                return 'Seeked and Buffered';
                            }
                        } catch (e) { }
                        await delay(250);
                    }

                    // Seek not confirmed in time — wait a flat 2s and take screenshot anyway
                    await delay(2000);
                    return 'Seeked (unconfirmed) — taking screenshot anyway';
                }
            });

            // Take the screenshot now that the script has finished its delay
            const screenshot = await chrome.tabs.captureVisibleTab(null, { format: 'png', quality: 100 });
            const overlayBlob = await embedTextOnImage(screenshot, sourceUrl);

            // ⬇️ TEMPORARY: Download the screenshot to verify what frame is being captured ⬇️
            // const reader = new FileReader();
            // reader.onloadend = () => {
            //     chrome.downloads.download({
            //         url: reader.result,
            //         filename: `dailymotion_simple_screenshot_${Date.now()}.jpg`
            //     });
            // };
            // reader.readAsDataURL(overlayBlob);

            return overlayBlob;

        } catch (err) {
            console.error('❌ Dailymotion simple capture failed:', err);
            return null;
        } finally {
            setCurrentTabId?.(null);
            await chrome.tabs.remove(tab.id);
        }
    }

    // ── Instagram / Facebook / TikTok / Twitter ───────────────────────

    if (platform === 'facebook' || platform === 'instagram' || platform === 'tiktok' || platform === 'twitter') {
        console.log(`🎬 Capturing mid-frame screenshot for ${platform} video:`, sourceUrl);
        try {
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: async (currentPlatform) => {
                    const delay = (ms) => new Promise(res => setTimeout(res, ms));
                    await new Promise(resolve => {
                        if (document.readyState === 'complete' || document.readyState === 'interactive') resolve();
                        else document.addEventListener('DOMContentLoaded', resolve, { once: true });
                    });

                    if (currentPlatform === 'twitter') {
                        // Twitter dynamically loads content, wait up to 8 seconds for an article (tweet) to appear
                        let waited = 0;
                        while (!document.querySelector('article') && waited < 8000) {
                            await delay(500);
                            waited += 500;
                        }
                        // Give it an extra second to render any images/media inside the tweet
                        await delay(1000);
                    } else {
                        await delay(500);
                    }

                    if (document.body.innerText.includes('unavailable') || document.body.innerText.includes("isn't available")) return 'Dead';
                    const video = document.querySelector('video');
                    if (video) video.muted = true;
                    await delay(300);
                    return 'Ready';
                },
                args: [platform]
            });

            const screenshot = await chrome.tabs.captureVisibleTab(null, { format: 'png', quality: 100 });
            const overlayBlob = await embedTextOnImage(screenshot, sourceUrl);

            return overlayBlob;

        } catch (err) {
            console.error('❌ IG/FB mid-frame capture failed:', err);
            return null;
        } finally {
            setCurrentTabId?.(null);
            await chrome.tabs.remove(tabId);
        }
    }

    console.warn('⚠️ Unknown platform:', platform);
    return null;
}

// ------------------------------------------------------------------
// Upload an array of { url, blob } screenshots to the backend.
// Single POST — URL as FormData key, screenshot file as value.
// Common form metadata fields sent once alongside all screenshots.
// Returns true on success, false on any network/server error.
// ------------------------------------------------------------------
export async function uploadBatch(batchScreenshots, platform, formData = {}) {
    if (!batchScreenshots.length) return true;

    try {
        const form = new FormData();
        console.log("formData", formData);

        // ── Add all form fields (handles both arrays and scalar values) ────────
        Object.entries(formData).forEach(([key, value]) => {
            if (Array.isArray(value)) {
                value.forEach(v => form.append(key, v));
            } else {
                if (value !== null && value !== undefined) {
                    form.append(key, value);
                }
            }
        });

        console.log("form", form);

        // ── Add Platform ────────
        form.append('platform', platform);

        // ── Array of URL and File pairs ──────────
        // ASP.NET Core model binder requires DOT notation for properties inside List<T>
        // when the property uses [FromForm] attribute (IFormFile inside nested class).
        // Format: url_Screenshot[0].url and url_Screenshot[0].screenshot
        batchScreenshots.forEach((item, index) => {
            const screenshotFile = new File([item.blob], 'screenshot.jpg', { type: 'image/jpeg' });
            form.append(`url_Screenshot[${index}].url`, item.url);
            form.append(`url_Screenshot[${index}].screenshot`, screenshotFile);
        });

        // ── DEBUG: Log full payload before sending ────────────────────────────
        console.log(`🛰 Uploading batch of ${batchScreenshots.length} screenshots — PAYLOAD INSPECTION:`);
        const payloadDebug = {};
        for (const [key, value] of form.entries()) {
            if (value instanceof File) {
                payloadDebug[key] = `File(name=${value.name}, size=${value.size}B, type=${value.type})`;
            } else {
                payloadDebug[key] = value;
            }
        }
        console.table(payloadDebug);
        console.log('formData keys count:', [...form.keys()].length);
        if ([...form.keys()].length === 0) {
            console.error('❌ PAYLOAD IS EMPTY — formData object received:', formData);
        }
        // ── End Debug ─────────────────────────────────────────────────────────

        const res = await fetch(`https://${API_ENDPOINT}/api/SaveScreenshot/post-urls`, {
            method: 'POST',
            body: form,
        });

        const rawText = await res.text();
        let parsed = null;
        try { parsed = JSON.parse(rawText); } catch (_) { /* non-JSON body */ }
        console.log('Batch upload response:', res.status, parsed ?? rawText);

        if (!res.ok) {
            console.error(`❌ Batch upload failed — status ${res.status}:`, rawText);
            return { ok: false, successUrls: [], failureDetails: [] };
        }

        // ── Parse per-URL success/failure from server response ─────────────────
        const successUrls = (parsed?.successData || []).map(d => d.sourceURL || d.videoUrl || d.videoURL || d.source_url_link).filter(Boolean);
        const failureDetails = (parsed?.failureData || []).map(d => ({
            url: d.sourceURL || d.videoUrl || d.videoURL || d.source_url_link || 'Unknown URL',
            reason: d.reason || 'Unknown reason'
        }));

        console.log(`✅ Server accepted ${parsed?.successCount ?? 0} | ❌ Rejected ${parsed?.failureCount ?? 0}`);
        if (failureDetails.length) {
            console.warn('❌ Failed URLs from server     :', failureDetails);
        }

        return { ok: true, successUrls, failureDetails };
    } catch (err) {
        console.error('❌ Batch upload threw:', err);
        return { ok: false, successUrls: [], failureDetails: [] };
    }
}
