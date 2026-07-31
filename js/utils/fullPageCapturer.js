// js/utils/fullPageCapturer.js
// Captures a high-resolution, full-page scrolling screenshot of the active tab.
//
// Key Features:
// 1. Scrolls page step-by-step to capture full scrollable height.
// 2. Uses PNG format + devicePixelRatio scaling for crystal-clear text on zoom.
// 3. Temporarily hides sticky headers during scroll so they don't duplicate.
// 4. Restores original scroll position and page state after capture.

export async function captureFullPageScreenshot(onProgress, maxPages = 4) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error('No active tab found');

    // Step 1: Inject page metric helper to measure scroll height and hide sticky headers
    const [metrics] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
            const origScrollY = window.scrollY;
            const viewportWidth = window.innerWidth;
            const viewportHeight = window.innerHeight;
            const totalHeight = Math.max(
                document.documentElement.scrollHeight,
                document.body.scrollHeight
            );
            const dpr = window.devicePixelRatio || 1;

            // Find sticky/fixed elements so we can hide them after the first slice
            const fixedEls = [];
            document.querySelectorAll('*').forEach(el => {
                const style = window.getComputedStyle(el);
                if (style.position === 'fixed' || style.position === 'sticky') {
                    fixedEls.push({ el, origDisplay: el.style.display });
                }
            });

            return { origScrollY, viewportWidth, viewportHeight, totalHeight, dpr, fixedCount: fixedEls.length };
        }
    });

    const { origScrollY, viewportWidth, viewportHeight, totalHeight, dpr } = metrics.result;

    // Cap total scroll height to maxPages viewports (e.g. 4 pages max)
    const targetHeight = Math.min(totalHeight, viewportHeight * maxPages);

    // Step 2: Loop through page height, scroll step-by-step, and capture PNG slices
    const slices = [];
    const step = viewportHeight;
    let y = 0;

    while (y < targetHeight) {
        // Scroll to y position
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            args: [y, y > 0],
            func: (scrollY, hideFixed) => {
                window.scrollTo(0, scrollY);
                // Hide sticky/fixed headers after first slice to prevent duplication
                if (hideFixed) {
                    document.querySelectorAll('*').forEach(el => {
                        const style = window.getComputedStyle(el);
                        if (style.position === 'fixed' || style.position === 'sticky') {
                            el.dataset.origOpacity = el.style.opacity;
                            el.style.opacity = '0';
                        }
                    });
                }
            }
        });

        // Wait 200ms for lazy images and fonts to render
        await new Promise(r => setTimeout(r, 200));

        // Capture visible viewport slice as high-res PNG
        const sliceDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
        slices.push({ y, dataUrl: sliceDataUrl });

        y += step;
        if (typeof onProgress === 'function') {
            onProgress(Math.min(100, Math.round((y / targetHeight) * 100)));
        }
    }

    // Step 3: Restore original scroll position and un-hide sticky headers
    await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [origScrollY],
        func: (scrollY) => {
            window.scrollTo(0, scrollY);
            document.querySelectorAll('*').forEach(el => {
                if (el.dataset.origOpacity !== undefined) {
                    el.style.opacity = el.dataset.origOpacity;
                    delete el.dataset.origOpacity;
                }
            });
        }
    });

    // Step 4: Stitch slices together on an HTML5 canvas at native high-DPI resolution
    return new Promise((resolve, reject) => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewportWidth * dpr);
        canvas.height = Math.round(targetHeight * dpr);
        const ctx = canvas.getContext('2d');

        let loadedCount = 0;
        slices.forEach(slice => {
            const img = new Image();
            img.onload = () => {
                // Draw slice at scaled Y position for crisp high resolution
                const drawY = Math.round(slice.y * dpr);
                ctx.drawImage(img, 0, drawY);
                loadedCount++;

                if (loadedCount === slices.length) {
                    // Export final stitched image as lossless high-res PNG
                    resolve(canvas.toDataURL('image/png'));
                }
            };
            img.onerror = () => reject(new Error('Failed to load image slice during stitching'));
            img.src = slice.dataUrl;
        });
    });
}
