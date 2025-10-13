// ============================================================================
// BACKGROUND SCRIPT - SPORTS EXTENSION
// ============================================================================

import { cleanUrl } from "./js/utils/ui.js";

// chrome.storage.local.remove("dropdownData", () => {
//   console.log("dropdownData cleared, loginInfo still preserved");
// });
const cached = chrome.storage.local.get(["loginInfo", "dropdownData"]);
console.log("🗂 Cached data:", cached);

let activeTabId = null;
let stopTracking = false;
let lastDetectedLang = "Unknown";
let iframes = [];
let m3u8TsUrl = null;
let flvUrl = null;

// ✅ 1 single function to collect everything in one DOM context
async function collectMediaInfo(tabId,includeIframes= true, includeFlv=true) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (includeIframes , includeFlv) => {
          // ✅ Clean URL helper — only removes query part if present
          const cleanUrl = (url) => {
            if (!url || typeof url !== "string") return null;
            const qIndex = url.indexOf("?");
            return qIndex !== -1 ? url.slice(0, qIndex).trim() : url.trim();
          };

          let source = [];
          let flv = null;
          let hls = null;
          
          const languageMap = {
              en: "English", hi: "Hindi", fr: "French", es: "Spanish", de: "German", nl: "Dutch", tr: "Turkish",
              zh: "Chinese", ja: "Japanese", ru: "Russian", ar: "Arabic", pt: "Portuguese", it: "Italian"
          };
          
          let detectedLang = document.documentElement.lang || navigator.language || "unknown";
          detectedLang = detectedLang.toLowerCase().split("-")[0];
          const language = languageMap[detectedLang] || detectedLang;
          
          if(includeIframes){
            console.log("🔍 Scanning for iframes...");
              const iframeUrls = new Set();
              // collect iframes
              document.querySelectorAll("iframe").forEach((iframe) => {
                let src = iframe.getAttribute("src");
                if (!src) return;
                if (src.startsWith("//")) src = "https:" + src;
                if (src.startsWith("http")) console.log("???????????",src),iframeUrls.add(cleanUrl(src));
              });
            console.log("-----------------------------------1");
              const allIframeUrls = [...iframeUrls];

              if (allIframeUrls.length === 1) {
                console.log("-----------------------------------2");
                source = allIframeUrls;
              } else if (allIframeUrls.length > 1) {
                console.log("-----------------------------------3");
                const filtered = allIframeUrls.filter((url) => {
                  if (/chatango|ads|recaptcha|youtube|vimeo|facebook/.test(url)) return false;
                  return /embed|stream|player|watch|court|channel|video/.test(url);
                });
                source = filtered;
              }
          }

          // 🎥 Collect FLV links
          // if(includeFlv){
          //   console.log("-----------------------------------4");
          //   if (window.dp && window.dp.options?.video?.url) {
          //     const u = window.dp.options.video.url;
          //     // if (u.includes(".m3u8")) hls = u;
          //     if (u.includes(".flv")) flv = cleanUrl(u);
          //   }
      
          //   const allScripts = [...document.querySelectorAll("script")].map(s => s.innerText).join("\n");
          //   const match = allScripts.match(/https?:\/\/[^\s"']+\.(flv)[^"']*/);
          //   if (match) flv = cleanUrl(match[0]);
          // }
    
          return { iframes: source, language, hls, flv };
        },
        args: [includeIframes, includeFlv]  // ✅ Proper argument passing
      });
    
      return result || { iframes: [], language: null, hls:null, flv:null };
    } catch (e) {
    console.warn("Injection failed:", e);
    return { iframes: [], language: null };
  }
}
  


chrome.webRequest.onCompleted.addListener(async (details) => {
  if (stopTracking || details.tabId !== activeTabId) return;

  const url = details.url;

  // 🎯 If .m3u8 found → highest priority → stop immediately
  if (url.includes(".m3u8")) {
    m3u8TsUrl = cleanUrl(url);
    const data = await collectMediaInfo(details.tabId, true, false);
    console.log("🎯 Found .m3u8:", m3u8TsUrl);
    iframes = data.iframes || [];
    lastDetectedLang = data.language || null;
    stopTracking = true;
    return;
  }

  // 🎯 If .ts found first → wait 2–3 sec for .m3u8
  if (url.includes(".ts")) {
    const tsUrl = cleanUrl(url);
    console.log("👀 Found .ts, waiting briefly for .m3u8...");

    // Wait up to 2 seconds for a .m3u8 request
    const foundM3u8 = await new Promise((resolve) => {
      let seenM3u8 = false;

      const timer = setTimeout(() => resolve(false), 2000); // 2s max wait

      const listener = (d) => {
        if (d.tabId === details.tabId && d.url.includes(".m3u8")) {
          seenM3u8 = true;
          clearTimeout(timer);
          chrome.webRequest.onCompleted.removeListener(listener);
          resolve(d.url);
        }
      };

      chrome.webRequest.onCompleted.addListener(listener, { urls: ["<all_urls>"] });
    });

    // Use whichever we found
    m3u8TsUrl = foundM3u8 ? cleanUrl(foundM3u8) : tsUrl;
    const data = await collectMediaInfo(details.tabId, true, false);
    console.log("🎯 Using stream:", m3u8TsUrl);
    iframes = data.iframes || [];
    lastDetectedLang = data.language || null;
    stopTracking = true;
  }

}, { urls: ["<all_urls>"] }, []);

  
chrome.webRequest.onBeforeRequest.addListener(async (details) => {
    if (stopTracking || details.tabId !== activeTabId) return;
    const url = details.url;
    if (url.includes(".flv")) {
      //   const data = await collectMediaInfo(details.tabId,);
      console.log("🎯 Media Info Found:-----------",url)
      flvUrl = cleanUrl(url);
      const data = await collectMediaInfo(details.tabId,false,false);
      iframes = data.iframes || [];
      lastDetectedLang = data.language || null;  
      m3u8TsUrl = data.hls; // reset m3u8 if flv found later
      stopTracking = true;
    }
  }, { urls: ["<all_urls>"] },
  []
);


  // 🧭 Handle tab switch or reload
chrome.tabs.onActivated.addListener((info) => {
  activeTabId = info.tabId;
  stopTracking = false;

  // Reseting vaalues for new tab
  lastDetectedLang = "Unknown";
  iframes = [];
  m3u8TsUrl = null;
  flvUrl = null;
   // Now fetch tab details
  chrome.tabs.get(info.tabId, (tab) => {
    console.log(`🪄 Switched to Tab ${info.tabId}. Listening fresh...`);
    console.log("🌐 Tab URL:", tab.url);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeTabId && changeInfo.status === "loading") {
    stopTracking = false;
    console.log(`🔄 Tab ${tabId} reloaded. Reset listener.`);
  }
});

async function waitForMediaReady(timeout = 2000) {
  const start = Date.now();
  return new Promise((resolve) => {
    const interval = setInterval(() => {
      const ready = (flvUrl || m3u8TsUrl) && iframes.length >= 0;
      if (ready || Date.now() - start > timeout) {
        clearInterval(interval);
        resolve({
          iframes: iframes || [],
          hls: m3u8TsUrl || null,
          flv: flvUrl || null,
          language: lastDetectedLang || "Unknown"
        });
      }
    }, 300);
  });
}

  
// 📡 Listen for popup requests
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "getCurrentStream" && msg.tabId === activeTabId) {
    console.log("📩 Popup asked for stream info — waiting for media to be ready...");

    waitForMediaReady().then((result) => {
      console.log("📤 Sending media info to popup:", result);
      sendResponse(result);
    });

    return true; // keep the message channel open
  }
  
})
