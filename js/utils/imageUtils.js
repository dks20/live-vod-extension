// js/utils/imageUtils.js
// Pure image utilities — zero Chrome API or background-state dependencies.
// Safe to import from any context (background, content, offscreen).

// ------------------------------------------------------------------
// ✅ FIX #9: Uses native fetch() to decode data-URLs.
// Old impl used atob() + char-by-char ArrayBuffer loop = O(n) CPU.
// fetch() delegates base64 decoding to the browser engine (C++ speed).
// ------------------------------------------------------------------
export async function dataURLToBlob(dataUrl) {
    const res = await fetch(dataUrl);
    return res.blob();
}

// ------------------------------------------------------------------
// Adds text overlay (URL + Timestamp) to an image data-URL.
// Uses OffscreenCanvas to draw text on top of the screenshot.
// Returns a Blob ready for upload.
// ------------------------------------------------------------------
export async function embedTextOnImage(imageDataUrl, url) {
    try {
        const blob = await dataURLToBlob(imageDataUrl); // must await — dataURLToBlob is async
        const bitmap = await createImageBitmap(blob);

        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);

        // 🕒 Timestamp
        const timestamp = new Date().toUTCString() + ' (UTC)';

        // 🧾 Overlay lines
        const lines = [
            `Source URL: ${url || ''}`,
            `Captured: ${timestamp}`,
        ];

        // 🎨 Text styling
        ctx.font = '16px Arial';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        ctx.textBaseline = 'top';

        const padding = 8;
        const lineHeight = 20;
        const boxWidth = Math.max(...lines.map(l => ctx.measureText(l).width)) + padding * 2;
        const boxHeight = lines.length * lineHeight + padding * 2;

        // 📦 Background box (top-left corner)
        ctx.fillRect(10, 10, boxWidth, boxHeight);

        // 🖋️ White text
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
