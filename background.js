// background.tracker.js - Minimal per-tab latest media URL tracker (m3u8/ts/flv)
// Tracks only the latest URL per type for each tab and resolves tabId == -1 via initiator probing

// tabId -> {
//   tabUrl: string|null,
//   lastAny: string|null,
//   m3u8: string|null,
//   ts: string|null,
//   flv: string|null,
//   language: string|null,
//   iframeSrc: string|null
// }
const tabIdToLatest = new Map();

// ✅ Clean URL helper — only removes query part if present
import { cleanUrl } from "./js/utils/ui.js";

// Case-insensitive regex for m3u8, ts, flv network requests
const mediaRegex = /^(https?:\/\/[^#?]*\.(m3u8|ts|flv|mp4))(?:[#?].*)?$/i;

function getExt(url) {
    try {
        const base = url.split('#')[0].split('?')[0];
        const file = base.split('/').pop() || '';
        const parts = file.split('.');
        return parts.length > 1 ? parts.pop().toLowerCase() : '';
    } catch (_) {
        return '';
    }
}

async function setLatestForTab(tabId, url, initiator = '') {
	if (tabId < 0 || !url) return;
	const ext = getExt(url);
	if (!['m3u8', 'ts', 'flv', 'mp4'].includes(ext)) return;

  const cleaned = cleanUrl(url);
	if (!cleaned) return;

	const current = tabIdToLatest.get(tabId) || {
		tabUrl: null, lastAny: null, m3u8: null, ts: null, flv: null, language: null, iframeSrc: null
	};
	current.lastAny = cleaned;
	current[ext] = cleaned;
	tabIdToLatest.set(tabId, current);

  let tabUrl = null;
	try {
		const tab = await chrome.tabs.get(tabId);
		tabUrl = tab?.url || null;
	} catch (_) {}

    if (tabUrl != current.tabUrl){
        collectMediaInfo(tabId, initiator).catch(() => {});
    }

}

async function getActiveTab() {
    try { const tabs = await chrome.tabs.query({ active: true, currentWindow: true }); return tabs?.[0] || null; }
    catch { return null; }
}

async function probeTab(tabId, url, initiator) {
    try {
        const resp = await chrome.tabs.sendMessage(tabId, { command: 'probeMediaUrl', url, initiator });
        return !!(resp && resp.match);
    } catch (_) {
        return false;
    }
}

async function sameSourceInPage(tabId, initiator) {
    try {
        const [result] = await chrome.scripting.executeScript({
            target: { tabId },
            func: (init) => {
                let isSame = false;
                try {
                    if (typeof init === 'string' && init) {
                        isSame = window.location.href.startsWith(init);
                        if (!isSame) {
                            const frames = document.getElementsByTagName('iframe');
                            for (const f of frames) {
                                if (f.src && f.src.startsWith(init)) { isSame = true; break; }
                            }
                        }
                    }
                } catch (_) { /* ignore */ }
                return isSame;
            },
            args: [initiator]
        });
        return !!result?.result;
    } catch (_) {
        return false;
    }
}

chrome.webRequest.onBeforeRequest.addListener(async (details) => {
    const url = details.url || '';
    if (!mediaRegex.test(url)) return;

    let tabId = details.tabId;
    // console.log("Request:", { tabId, url });

    if (tabId == null || tabId < 0) {
        const initiator = details.initiator || '';
        const active = await getActiveTab();

        if (active) {
            const activeMatch = await probeTab(active.id, url, initiator);
            if (activeMatch) tabId = active.id;
        }

        if (tabId == null || tabId < 0) {
            try {
                const tabs = await chrome.tabs.query({});
                for (const t of tabs) {
                    const ok = await probeTab(t.id, url, initiator);
                    if (ok) { tabId = t.id; break; }
                }
            } catch (_) { /* ignore */ }
        }

        if ((tabId == null || tabId < 0) && active && initiator) {
            const same = await sameSourceInPage(active.id, initiator);
            if (same) tabId = active.id;
        }
    }

    if (tabId != null && tabId >= 0) setLatestForTab(tabId, url, details.initiator || '');
}, { urls: ["<all_urls>"] });

chrome.tabs.onRemoved.addListener((tabId) => {
    tabIdToLatest.delete(tabId);
});

// ------------------- MESSAGE HANDLER (POPUP <-> BACKGROUND) -------------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Listen for the specific message from your popup script
  if (msg.action === "getCurrentStream" && msg.tabId) {
    const tabId = msg.tabId;
    // const data = latestMedia[tabId] || null;
    // const { tabId } = message;
    const data = tabIdToLatest.get(tabId) || { } ;
    console.log(`Popup requested data for its tab (${tabId}):`, data.lastAny,tabIdToLatest);
        sendResponse({
            tabUrl: data.tabUrl ?? null,
            lastAny: data.lastAny ?? null,
            m3u8: data.m3u8 ?? null,
            ts: data.ts ?? null,
            flv: data.flv ?? null,
            language: data.language ?? null,
            iframeSrc: data.iframeSrc ?? null
        });
    }
  // Return true to indicate that you will be sending a response asynchronously.
  return true;
});


async function collectMediaInfo(tabId, initiator) {
	// 1) Tab URL
	let tabUrl = null;
	try {
		const tab = await chrome.tabs.get(tabId);
		tabUrl = tab?.url || null;
	} catch (_) {}

	// 2) Page language (human name or full tag) + matching iframe src (if any)
	let language = null;
	let iframeSrc = null;
	try {
		const [res] = await chrome.scripting.executeScript({
			target: { tabId },
			func: (init) => {
				const langTag = document.documentElement?.lang || navigator.language || null;

				// Try to get a human-readable language name if supported
				let humanLang = null;
				try {
					if (langTag && typeof Intl?.DisplayNames === 'function') {
						const dn = new Intl.DisplayNames(['en'], { type: 'language' });
						humanLang = dn.of(langTag) || null;
					}
				} catch (_) {}

				let matched = null;
				try {
					if (init && typeof init === 'string') {
						const frames = document.getElementsByTagName('iframe');
						for (const f of frames) {
							if (f.src && f.src.startsWith(init)) { matched = new URL(f.src).href; break; }
						}
					}
				} catch (_) {}

                // Fallback: if no match via initiator, collect iframe URLs and pick one sensible candidate
				if (!matched) {
					try {
						const iframeUrls = new Set();
						// collect iframes
						document.querySelectorAll('iframe').forEach((iframe) => {
							let src = iframe.getAttribute('src');
							if (!src) return;
							// normalize protocol-relative URLs
							if (src.startsWith('//')) src = (location.protocol === 'http:' ? 'http:' : 'https:') + src;
							if (!/^https?:/i.test(src)) return;
							try { src = new URL(src, location.href).href; } catch (_) { return; }
							iframeUrls.add(src);
						});

						const allIframeUrls = [...iframeUrls];
						if (allIframeUrls.length === 1) {
							matched = allIframeUrls[0];
						} else if (allIframeUrls.length > 1) {
							const blacklist = /chatango|ads|advert|recaptcha|youtube|vimeo|facebook|doubleclick|googletag/i;
							const keyword = /embed|stream|player|watch|court|channel|video/i;
							const filtered = allIframeUrls.filter((url) => !blacklist.test(url) && keyword.test(url));
							matched = (filtered[0] || allIframeUrls[0]) || null;
						}
					} catch (_) { /* ignore */ }
				}

				// Prefer full human-readable language; else full tag
				return { language: humanLang || langTag, matched };
			},
			args: [initiator || '']
		});
		language = res?.result?.language || null;
		iframeSrc = res?.result?.matched || null;
	} catch (_) {}

	// 3) Merge into map
	const current = tabIdToLatest.get(tabId) || {
		tabUrl: null, lastAny: null, m3u8: null, ts: null, flv: null, language: null, iframeSrc: null
	};
	if (tabUrl) current.tabUrl = tabUrl;
	if (language) current.language = language;
	if (iframeSrc) current.iframeSrc = iframeSrc;
	tabIdToLatest.set(tabId, current);
}



// async function collectMediaInfo(tabId) {
// 	// 1) Page language (human name or full tag) + matching iframe src (if any)
// 	let language = null;
// 	let iframeSrc = null;
// 	try {
// 		const [res] = await chrome.scripting.executeScript({
// 			target: { tabId },
// 			func: () => {
// 				const langTag = document.documentElement?.lang || navigator.language || null;

// 				// Try to get a human-readable language name if supported
// 				let humanLang = null;
// 				try {
// 					if (langTag && typeof Intl?.DisplayNames === 'function') {
// 						const dn = new Intl.DisplayNames(['en'], { type: 'language' });
// 						humanLang = dn.of(langTag) || null;
// 					}
// 				} catch (_) {}

//         const clean = (u) => {
//           if (!u || typeof u !== 'string') return null;
//           const q = u.indexOf('?');
//           return q !== -1 ? u.slice(0, q).trim() : u.trim();
//         };

// 				console.log("🔍 Scanning for iframes...");
//         const iframeUrls = new Set();
//         // collect iframes
//         document.querySelectorAll("iframe").forEach((iframe) => {
//           let src = iframe.getAttribute("src");
//           if (!src) return;
//           if (src.startsWith("//")) src = "https:" + src;
//           if (src.startsWith("http")) console.log("???????????", src), iframeUrls.add(clean(src));
//         });
//         console.log("-----------------------------------1");
//         const allIframeUrls = [...iframeUrls];

//         if (allIframeUrls.length === 1) {
//           console.log("-----------------------------------2");
//           source = allIframeUrls;
//         } else if (allIframeUrls.length > 1) {
//           console.log("-----------------------------------3");
//           const filtered = allIframeUrls.filter((url) => {
//             if (/chatango|ads|recaptcha|youtube|vimeo|facebook/.test(url)) return false;
//             return /embed|stream|player|watch|court|channel|video/.test(url);
//           });
//           source = filtered;
//         }

// 				// Prefer full human-readable language; else full tag
// 				return { language: humanLang || langTag, matched : source};
// 			},
// 		});
// 		language = res?.result?.language || null;
// 		iframeSrc = res?.result?.matched || null;
// 	} catch (_) {}
// }

