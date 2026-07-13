# MediaScan Chrome Extension

A Chrome extension for content identification and takedown reporting. Available for YouTube, Instagram, Facebook, Twitter, TikTok, Dailymotion, and any UGC platform via custom URL entry.

## Tech Stack

- Manifest V3
- Vanilla JavaScript (ES modules)
- Chrome Extensions API (side panel, tabs, storage, webRequest)

## Features

### Social Media Reporting

- Paste one or hundreds of URLs from YouTube, Instagram, Facebook, Twitter, TikTok, or Dailymotion.
- Each URL gets validated against the backend to confirm it exists and extract metadata.
- Choose **Each URL** (one screenshot per URL — the extension navigates to each URL and captures it) or **Same profile** (one screenshot of the profile page covers every URL in the batch).
- All URLs in a batch share the same metadata (client, asset, country, audio language, infringement type, keyword).

### Live / VOD Sports Match Discovery

- Scans active browser tab for streaming media URLs (m3u8, ts, flv, mp4).
- Records live sessions and uploads recordings to S3 via multipart upload.

### Marketplace Reporting

- Auto-extracts product details from marketplace pages (facebook marketplace , meta-ads etc.).
- One-click screenshot and submit for counterfeit / copyright infringement.

## Setup

1. Clone the repo.
2. Go to `chrome://extensions` in Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the project folder.
5. The extension opens as a side panel (click the extension icon).

## Project Structure

```
├── popup.html / popup.js / popup.css    → Side panel UI
├── background.js                        → Service worker entry point
├── manifest.json                        → MV3 manifest
├── api.js                               → Backend API calls
├── js/
│   ├── config.js                        → Constants (element IDs, endpoints, DB config)
│   ├── platforms.js                     → Platform registry + URL detection
│   ├── state.js                         → Shared popup state (toggle, platform, screenshots)
│   ├── background/
│   │   ├── automation.js                → Batch screenshot automation loop
│   │   ├── messageHandlers.js           → Background message handlers for each action
│   │   ├── messageRouter.js             → Routes incoming messages to handlers
│   │   └── screenshot.js                → Single-URL screenshot capture + upload
│   ├── modules/
│   │   ├── dom.js                       → DOM element references + layout helpers
│   │   ├── urlList.js                   → URL list rendering + management
│   │   ├── toggle.js                    → Upload mode toggle + Live/VOD toggle
│   │   ├── form.js                      → Form data assembly + keyword defaults
│   │   ├── screenshots.js               → Screenshot capture functions
│   │   ├── dropdowns.js                 → Dropdown initialization + defaults
│   │   ├── capture.js                   → Live recording capture + S3 upload
│   │   └── aiExtractor.js              → Marketplace product auto-extraction
│   └── utils/
│       ├── ui.js                        → Toast messages + button state helpers + image overlay
│       ├── storage.js                   → IndexedDB job store (per-platform URL queues)
│       ├── validation.js                → Form + URL validation
│       └── s3Upload.js                  → Multipart S3 uploader
```

## API Endpoints

The extension communicates with an ASP.NET Core backend at `172.168.1.64` (configurable in `js/config.js`):

| Endpoint | Purpose |
|---|---|
| `POST /api/account/authenticate` | User login |
| `GET /api/DropdownData` | Fetch dropdown options (clients, assets, audio languages, etc.) |
| `POST /api/saveURLs/{platform}` | Phase 1 — validate URLs and get back metadata |
| `POST /api/SaveScreenshot/post-urls` | Phase 2 — submit screenshots with URLs |
| `POST /api/discovery` | Submit discovery (sports / marketplace) |
| `POST /api/VideoCapture/InitiateMultipartUpload` | Initiate S3 multipart upload |
| `PUT /presigned-url` | Upload a single multipart part |
| `POST /api/VideoCapture/CompleteMultipartUpload` | Complete S3 multipart upload |


