// ============================================================================
// BACKGROUND SCRIPT - SPORTS EXTENSION
// ============================================================================

// chrome.storage.local.remove("dropdownData", () => {
//   console.log("dropdownData cleared, loginInfo still preserved");
// });
const cached = chrome.storage.local.get(["loginInfo", "dropdownData"]);
console.log("🗂 Cached data:", cached);

