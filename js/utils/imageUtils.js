// js/utils/imageUtils.js
// Pure image utilities — zero Chrome API or background-state dependencies.
// Safe to import from any context (background, content, offscreen).

// ------------------------------------------------------------------
// Uses native fetch() to decode data-URLs.
// Old impl used atob() + char-by-char ArrayBuffer loop = O(n) CPU.
// fetch() delegates base64 decoding to the browser engine (C++ speed).
// ------------------------------------------------------------------
export async function dataURLToBlob(dataUrl) {
    const res = await fetch(dataUrl);
    return res.blob();
}

// ------------------------------------------------------------------
// Stamps multi-line overlay text onto an image data-URL.
// Uses OffscreenCanvas — works in service worker (background.js).
// Input:  imageDataUrl — data:image/... string from captureVisibleTab / canvas
//         overlayText  — newline-separated string, built by the caller
// Output: Blob (JPEG) with the text box burned into the top-left corner.
//
// Same contract as addTextOverlay() in utils/ui.js, which does the same
// job for the popup context (uses DOM canvas; returns data URL instead of Blob).
// ------------------------------------------------------------------
export async function embedTextOnImage(imageDataUrl, overlayText) {
    try {
        const blob = await dataURLToBlob(imageDataUrl);
        const bitmap = await createImageBitmap(blob);

        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);

        // Text styling — kept identical to addTextOverlay so screenshots
        // look consistent regardless of which path captured them.
        ctx.font = '16px Arial';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        ctx.textBaseline = 'top';

        const lines = overlayText.split('\n');
        const padding = 8;
        const lineHeight = 20;
        const boxWidth = Math.max(...lines.map(l => ctx.measureText(l).width)) + padding * 2;
        const boxHeight = lines.length * lineHeight + padding * 2;

        // Semi-transparent background box in the top-left corner.
        ctx.fillRect(10, 10, boxWidth, boxHeight);

        // White text on top of the box.
        ctx.fillStyle = 'white';
        lines.forEach((line, i) => {
            ctx.fillText(line, 10 + padding, 10 + padding + i * lineHeight);
        });

        return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 });

    } catch (ex) {
        console.error('Overlay failed:', ex);
        throw ex;
    }
}
