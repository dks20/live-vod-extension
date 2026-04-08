/**
 * Dropdown System Module - Simplified
 * 
 * Handles all dropdown functionality including:
 * - Loading data from API
 * - Managing user selections
 * - Saving/loading defaults
 * - Client-specific validation (Nagra clients)
 */

import { DROPDOWN_TYPES, CSS_CLASSES, SUCCESS_MESSAGES, isSportsPlatform, getCurrentPlatform } from '../config.js';
import { displaySuccessMessage, displayLoadingErrorMessage, hideLoadingMessage } from '../utils/ui.js';
import { saveDropdownDefaults, loadDropdownDefaults, deleteDropdownDefaults, checkIsNagraClient, deleteKeywordDefault } from '../utils/storage.js';
import { fetchAssets } from '../../api.js';

// Store dropdown container states (open/closed, selected values)
const dropdownStates = {};


// Store selected IDs for each dropdown type
// Used to track what user has selected and for saving defaults
const selectedValues = {
  client: null,        // Selected client ID
  asset: null,         // Selected asset ID  
  tvChannel: null,     // Selected TV channel ID
  searchEngine: null,
  country: null,       // Selected country ID
  audioLanguage: [],   // Selected language ID (Always Array)
  infringement: null,  // Selected infringement type ID
  clientShare: null,   // Selected client share (yes/no)
  qualityOfPrint: null,
  subtitleLanguage: [], // Multi-select for subtitle language
};


/**
 * Load dropdown data into all dropdowns 
 * Called when API data is received to populate all dropdown options
 */
export function loadDropdownData(data) {
  console.log("Loading dropdown data...");

  // Populate each dropdown with its corresponding data
  // Uses 'id' as value and 'name' as display text
  populateDropdown(DROPDOWN_TYPES.CLIENT, data.clients || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.SEARCH_ENGINE, data.searchengines || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.TV_CHANNELS, data.channels || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.COUNTRY, data.countries || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.INFRINGEMENT, data.infringementtypes || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.AUDIO_LANGUAGE, data.languages || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.WEBSITE_LANGUAGE, data.languages || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.PRINT_QUALITY, data.qualityofprints || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.SUBTITLE_LANGUAGE, data.languages || [], 'id', 'name');

  // Client share is hardcoded as it's just Yes/No
  populateDropdown(DROPDOWN_TYPES.CLIENT_SHARE, [
    { id: 'yes', name: 'Yes' },
    { id: 'no', name: 'No' }
  ], 'id', 'name');
}

/**
 * Initialize all dropdowns on the page
 * Sets up event listeners and initial state for each dropdown container
 */
export function initializeAllDropdowns() {
  console.log("Initializing all dropdowns...");

  // Find all dropdown containers and initialize each one
  document.querySelectorAll(".dropdown-container").forEach(container => {
    const type = container.dataset.dropdown; // Get dropdown type from HTML data attribute
    initializeDropdownContainer(container, type);
    // console.log(`Initialized ${type} dropdown`);
  });
}

/**
 * Initialize individual dropdown container with event listeners
 */
function initializeDropdownContainer(container, type) {
  const input = container.querySelector('.dropdown-input');
  const content = container.querySelector('.dropdown-content');
  const searchBox = container.querySelector('.search-box');
  const itemsContainer = container.querySelector('.dropdown-items');
  const caret = container.querySelector('.dropdown-caret');
  const clearBtn = container.querySelector('.dropdown-clear-btn');
  const inputGroup = container.closest('.input-group');

  // Store dropdown state
  dropdownStates[type] = {
    container, input, content, searchBox, itemsContainer, caret, inputGroup, clearBtn,
    selectedId: null, selectedLabel: null, isOpen: false, items: [] // Added items storage
  };

  // console.log("dropdownStates---------------", dropdownStates);

  // Setup event listeners
  input.addEventListener('click', () => toggleDropdownVisibility(type));
  input.addEventListener('focus', () => input.classList.add(CSS_CLASSES.LABEL_UP));

  // Clear button functionality
  if (clearBtn) {
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation(); // Prevent opening dropdown
      clearDropdownSelection(type);
    });
  }

  // Click outside to close
  document.addEventListener('click', (e) => {
    if (!container.contains(e.target)) {
      hideDropdownMenu(type);
    }
  });

  // Search functionality
  searchBox.addEventListener('input', (e) => filterDropdownItems(type, e.target.value));

  // Item selection
  itemsContainer.addEventListener('click', (e) => {
    if (e.target.classList.contains(CSS_CLASSES.DROPDOWN_ITEM)) {
      selectDropdownItem(type, e.target.dataset.value, e.target.textContent);
    }
  });

  updateDropdownLabelState(type);
}

/**
 * Toggle dropdown visibility (open/close)
 */
function toggleDropdownVisibility(type) {
  const state = dropdownStates[type];
  if (!state) return;

  if (state.isOpen) {
    hideDropdownMenu(type);
  } else {
    showDropdownMenu(type);
  }
}

/**
 * Show dropdown menu
 */
function showDropdownMenu(type) {
  const state = dropdownStates[type];
  if (!state) return;

  state.isOpen = true;
  state.content.classList.add(CSS_CLASSES.SHOW);
  state.caret.classList.add(CSS_CLASSES.UP);
  state.input.classList.add(CSS_CLASSES.LABEL_UP);
  state.searchBox.focus();
}

/**
 * Hide dropdown menu
 */
function hideDropdownMenu(type) {
  const state = dropdownStates[type];
  if (!state) return;

  state.isOpen = false;
  state.content.classList.remove(CSS_CLASSES.SHOW);
  state.caret.classList.remove(CSS_CLASSES.UP);
  updateDropdownLabelState(type);
}

/**
 * Select dropdown item
 */
async function selectDropdownItem(type, id, label) {
  const state = dropdownStates[type];
  if (!state) return;

  // Handle Multi-Select for Subtitle Language OR Audio Language (only on vod/live)
  if (type === DROPDOWN_TYPES.SUBTITLE_LANGUAGE ||
    (type === DROPDOWN_TYPES.AUDIO_LANGUAGE && (isSportsPlatform(getCurrentPlatform())))) {

    // Ensure array for audioLanguage if switching from single select
    if (type === DROPDOWN_TYPES.AUDIO_LANGUAGE && !Array.isArray(selectedValues[type])) {
      selectedValues[type] = selectedValues[type] ? [selectedValues[type]] : [];
    }

    const index = selectedValues[type].indexOf(id);
    const maxSelection = type === DROPDOWN_TYPES.AUDIO_LANGUAGE ? 4 : 5; // 4 for Audio, 5 for Subtitle

    if (index === -1) {
      // Check limit
      if (selectedValues[type].length >= maxSelection) {
        // Optional: Show a toast or alert
        // alert(`You can select up to ${maxSelection} languages.`);
        return;
      }
      selectedValues[type].push(id);
    } else {
      selectedValues[type].splice(index, 1);
    }

    // Update UI for multi-select
    const item = state.itemsContainer.querySelector(`[data-value="${id}"]`);
    if (item) item.classList.toggle('selected');

    // Update input text
    state.input.value = selectedValues[type].length > 0 ? `${selectedValues[type].length} Selected` : '';
    state.input.setAttribute('data-value', JSON.stringify(selectedValues[type]));

    // Render chips
    renderSelectedLanguageChips(type);

    updateDropdownLabelState(type);
    // Do NOT close dropdown
    return;
  }

  state.selectedId = id;
  state.selectedLabel = label;

  // Update UI
  state.input.value = label;
  state.input.setAttribute('data-value', id);

  // Clear search and reset visibility
  state.searchBox.value = '';
  showAllDropdownItems(type);

  hideDropdownMenu(type);
  updateDropdownLabelState(type);

  // Update global selected values
  if (type === DROPDOWN_TYPES.AUDIO_LANGUAGE) {
    selectedValues[type] = [id]; // Always store as array
    console.log(`Selected ${type} (Single-Array): ${label} (ID: ${id})`);
  } else {
    selectedValues[type] = id;
    console.log(`Selected ${type}: ${label} (ID: ${id})`);
  }

  // Handle special cases
  if (type === DROPDOWN_TYPES.CLIENT) {
    // const isNagraClient = await checkIsNagraClient(id);
    // console.log("🗂 Is Nagra Client:", isNagraClient);
    updateDDLIndex1Requirement(id);
    handleClientSelection(id, false);

  }

  // Update button visibility when selections change
  if (window.updateDefaultButtons) {
    window.updateDefaultButtons();
  }
}

// Add to dropdowns.js - Update UI when client changes
async function updateDDLIndex1Requirement(clientId) {
  const ddlInput1 = document.getElementById('ddlInput1');
  const ddlLabel = document.querySelector('label[for="ddlInput1"]');

  if (!ddlInput1 || !ddlLabel) return;

  const isNagra = await checkIsNagraClient(clientId);

  if (isNagra) {
    ddlInput1.required = true;
    // ddlInput1.style.borderColor = '#1a73e8'; // Blue border
    ddlLabel.innerHTML = 'DDL Index 1 <span style="color: red;">*</span>';
    console.log("🔵 DDL Index 1 is now MANDATORY (Nagra client)");
  } else {
    ddlInput1.required = false;
    ddlInput1.style.borderColor = '';
    ddlLabel.innerHTML = 'DDL Index 1';
    console.log("⚪ DDL Index 1 is optional (Non-Nagra client)");
  }
}

/**
 * Populate dropdown with data
 */
function populateDropdown(type, items, valueField, labelField) {
  const state = dropdownStates[type];
  if (!state) {
    console.warn(`Dropdown ${type} not found`);
    return;
  }

  // console.log(`Populating ${type} with ${items.length} items`);

  const html = items.map(item => {
    const isSelected = Array.isArray(selectedValues[type])
      ? selectedValues[type].includes(item[valueField])
      : selectedValues[type] === item[valueField];
    const selectedClass = isSelected ? 'selected' : '';
    return `<div class="${CSS_CLASSES.DROPDOWN_ITEM} ${selectedClass}" data-value="${item[valueField]}">${item[labelField]}</div>`;
  }).join('');

  state.items = items || []; // Store raw items for fast access
  state.itemsContainer.innerHTML = html;
}

/**
 * Auto-select Website Language based on scraped text
 * Uses fuzzy matching and Intl.DisplayNames
 */
export function autoSelectWebsiteLanguage(scrapedInput) {
  if (!scrapedInput) return false;

  const type = DROPDOWN_TYPES.WEBSITE_LANGUAGE;
  const state = dropdownStates[type];

  if (!state || !state.items || state.items.length === 0) {
    console.warn("Website Language dropdown not ready or empty");
    return false;
  }

  console.log(`🔍 [Language Method] Auto-selecting for input: "${scrapedInput}"`);

  // 1. Normalize Input
  let searchTerms = [scrapedInput.toLowerCase()];

  // Try to convert code to full name (e.g., "pt-BR" -> "Portuguese (Brazil)")
  try {
    if (typeof Intl?.DisplayNames === 'function') {
      const dn = new Intl.DisplayNames(['en'], { type: 'language' });
      const fullName = dn.of(scrapedInput);
      console.log(`   ➜ Intl Converted "${scrapedInput}" to name: "${fullName}"`);

      if (fullName && fullName.toLowerCase() !== searchTerms[0]) {
        searchTerms.push(fullName.toLowerCase());

        // Also add base name (e.g., "Portuguese" from "Portuguese (Brazil)")
        if (fullName.includes("(") || fullName.includes("-")) {
          // Split by common separators and take first part
          const baseName = fullName.split(/[(-]/)[0].trim().toLowerCase();
          console.log(`   ➜ Extracted base name: "${baseName}"`);
          if (baseName && baseName !== searchTerms[0]) {
            searchTerms.push(baseName);
          }
        }
      }
    }
  } catch (e) {
    console.log("   ⚠️ Intl conversion failed, using raw input only", e);
  }

  console.log("   📋 Generated Search Terms:", searchTerms);
  console.log(`   📋 Checking against ${state.items.length} dropdown items...`);

  // 2. Find Match
  let match = null;

  // Iterate safely through stored items
  for (const term of searchTerms) {
    console.log(`   🔎 Trying to match term: "${term}"`);

    // Strategy A: Exact Name Match
    match = state.items.find(item => item.name.toLowerCase() === term);
    if (match) {
      console.log(`     ✅ Exact match found: "${match.name}" (ID: ${match.id})`);
      break;
    }

    // Strategy B: Item "starts with" term (e.g. term "Portuguese" matches "Portuguese (Brazil)")
    match = state.items.find(item => item.name.toLowerCase().startsWith(term));
    if (match) {
      console.log(`     ✅ 'Starts with' match found: "${match.name}" (ID: ${match.id})`);
      break;
    }

    // Strategy C: Term contains item name (e.g. "English (US)" matches "English")
    match = state.items.find(item => term.includes(item.name.toLowerCase()));
    if (match) {
      console.log(`     ✅ 'Contains' match found: "${match.name}" (ID: ${match.id})`);
      break;
    }
  }

  // 3. Select logic
  if (match) {
    console.log(`   🎯 FINAL SELECTION: ${match.name}`);
    setDropdownSelection(type, match.id, match.name);
    selectedValues[type] = match.id; // Update global store
    return true;
  } else {
    console.warn(`   ❌ No matching language found for: ${scrapedInput}`);
    // Optional: Set input value to show what was found (readonly might block this, but we can try)
    // state.input.value = scrapedInput + " (Unknown)";
    return false;
  }
}

/**
 * Clear dropdown selection and reset to empty state
 */
function clearDropdownSelection(type) {
  const state = dropdownStates[type];
  if (!state) return;

  state.selectedId = null;
  state.selectedLabel = null;

  // Reset UI
  state.input.value = '';
  state.input.removeAttribute('data-value');
  state.searchBox.value = '';

  // Handle Multi-Select Clear or Audio Language Clear (Always Array)
  if (type === DROPDOWN_TYPES.SUBTITLE_LANGUAGE || type === DROPDOWN_TYPES.AUDIO_LANGUAGE) {
    selectedValues[type] = [];
    const selectedItems = state.itemsContainer.querySelectorAll('.dropdown-item.selected');
    selectedItems.forEach(el => el.classList.remove('selected'));

    // Only render chips for multi-select capable ones IF needed, 
    // but for single-mode Audio, we rely on standard UI (cleared input).
    // If we are in 'default' mode for Audio, chips might be relevant depending on previous logic.
    // However, clearDropdownSelection typically wipes everything.

    if (type === DROPDOWN_TYPES.SUBTITLE_LANGUAGE ||
      (type === DROPDOWN_TYPES.AUDIO_LANGUAGE && (isSportsPlatform(getCurrentPlatform())))) {
      renderSelectedLanguageChips(type);
    }
  } else {
    selectedValues[type] = null;
  }

  // Only clear items for asset dropdown
  if (type === DROPDOWN_TYPES.ASSET) {
    state.itemsContainer.innerHTML = '';
    if (state.searchBox) {
      state.searchBox.style.cursor = "text";
    }
  } else {
    // Reset visibility for all items
    if (state.itemsContainer.children.length > 0) {
      showAllDropdownItems(type);
    }
  }

  updateDropdownLabelState(type);
  // selectedValues[type] = null; // Handled above
}

/**
 * Set dropdown selection programmatically
 */
function setDropdownSelection(type, id, label) {
  const state = dropdownStates[type];
  if (!state) return;

  state.selectedId = id;
  state.selectedLabel = label;
  state.input.value = label;
  state.input.setAttribute('data-value', id);
  updateDropdownLabelState(type);
}

/**
 * Filter dropdown items
 */
function filterDropdownItems(type, searchTerm) {
  const state = dropdownStates[type];
  if (!state) return;

  const items = state.itemsContainer.querySelectorAll(`.${CSS_CLASSES.DROPDOWN_ITEM}`);
  const term = searchTerm.toLowerCase();

  items.forEach(item => {
    const text = item.textContent.toLowerCase();
    item.style.display = text.includes(term) ? 'block' : 'none';
  });
}

/**
 * Show all dropdown items (reset filter)
 */
function showAllDropdownItems(type) {
  const state = dropdownStates[type];
  if (!state) return;

  const items = state.itemsContainer.querySelectorAll(`.${CSS_CLASSES.DROPDOWN_ITEM}`);
  items.forEach(item => {
    item.style.display = 'block';
  });
}

/**
 * Update dropdown label and styling state
 */
/**
 * Update dropdown label and styling state
 */
function updateDropdownLabelState(type) {
  const state = dropdownStates[type];
  if (!state) return;

  const hasValue = !!state.input.value?.trim();
  const isRequired = state.input.hasAttribute('required');

  state.input.classList.toggle(CSS_CLASSES.HAS_VALUE, hasValue);

  // Only show error (empty class) if field is required and empty
  if (isRequired && !hasValue) {
    state.input.classList.add(CSS_CLASSES.EMPTY);
  } else {
    state.input.classList.remove(CSS_CLASSES.EMPTY);
  }

  state.input.classList.add(CSS_CLASSES.LABEL_UP);
  state.inputGroup.classList.toggle(CSS_CLASSES.HAS_VALUE, hasValue);

  // Toggle clear button visibility
  if (state.clearBtn) {
    state.clearBtn.style.display = hasValue ? 'block' : 'none';
  }
}

/**
 * Refresh styles for all dropdowns (useful when required attributes change)
 */
export function refreshAllDropdownStyles() {
  Object.keys(dropdownStates).forEach(type => {
    updateDropdownLabelState(type);
  });
}

/**
 * Handle client selection (fetch assets)
 */
async function handleClientSelection(clientId, isSelected = false) {
  console.log(`Client selected, getting assets...`);

  // Get the asset dropdown state to access its search box
  const assetState = dropdownStates[DROPDOWN_TYPES.ASSET];

  // Reset cursor style and placeholder when starting to fetch assets
  if (assetState && assetState.searchBox) {
    assetState.searchBox.style.cursor = "text";
    assetState.searchBox.placeholder = "Search assets...";
  }

  // Clear asset selection only when client is changed
  if (!isSelected) {
    selectedValues.asset = null;
    clearDropdownSelection(DROPDOWN_TYPES.ASSET);
  }
  else {
    console.log("asset already selected, getting other assets...");
  }

  // Fetch assets using existing API function
  try {
    displaySuccessMessage("Connecting to mediacScan to fetch assets...", 0);
    // changing cursor style and placeholder when waiting for assets
    if (assetState && assetState.searchBox) {
      assetState.searchBox.placeholder = "Loading assets...";
      assetState.searchBox.style = "cursor:not-allowed";
    }
    const result = await fetchAssets(clientId);

    if (result.success && result.data) {
      hideLoadingMessage()
      if (result.data.length > 0) {
        populateDropdown(DROPDOWN_TYPES.ASSET, result.data, 'id', 'name');
        console.log(`Found ${result.data.length} assets`);
        // Reset cursor style when assets are found
        if (assetState && assetState.searchBox) {
          assetState.searchBox.style.cursor = "text";
        }
      }
      else {
        // changing cursor style and placeholder when no assets found 
        if (assetState && assetState.searchBox) {
          assetState.searchBox.placeholder = "No assets found";
          assetState.searchBox.style = "cursor:not-allowed";
        }
        console.log("No assets found for this client");
      }
    } else {
      // changing cursor style and placeholder when not able to fetch assets
      if (assetState && assetState.searchBox) {
        assetState.searchBox.placeholder = "Not able to fetch assets";
        assetState.searchBox.style = "cursor:not-allowed";
      }
      displayLoadingErrorMessage("Failed to fetch assets , check mediascan", 3000);
      console.error("Failed to fetch assets:", result.error);
    }
  } catch (error) {
    console.error("Failed to fetch assets:", error);
  }
}

/**
 * Get selected value for dropdown
 */
export function getSelectedValue(type) {
  return selectedValues[type] || null;
}

/**
 * Clear language selections (audio and subtitle)
 * Used when switching platforms to reset language state
 */
export function clearLanguageSelections() {
  // Reset audio language array
  selectedValues[DROPDOWN_TYPES.AUDIO_LANGUAGE] = [];

  // Reset subtitle language array
  selectedValues[DROPDOWN_TYPES.SUBTITLE_LANGUAGE] = [];

  console.log("🗑️ Language selectedValues cleared");
}

/**
 * Clear ALL language chip UI elements and reset language dropdown selections.
 *
 * This is called when the user switches between platforms (e.g. YouTube → VOD)
 * to prevent language chips from the previous session persisting into the new one.
 *
 * It does three things:
 *  1. Resets the underlying selectedValues state via clearLanguageSelections()
 *  2. Clears the chip DOM elements from both the mandatory and non-mandatory containers
 *  3. Resets the audio and subtitle dropdown inputs so they appear empty
 */
export function clearAllLanguageChips() {
  // Step 1: Reset internal selectedValues state for audio + subtitle languages
  clearLanguageSelections();

  // Step 2: Remove all rendered chip elements from the mandatory chips container
  const mandatoryContainer = document.getElementById('mandatory-chips-container');
  if (mandatoryContainer) {
    mandatoryContainer.innerHTML = '';
  }

  // Step 3: Remove all rendered chip elements from the non-mandatory chips container
  const nonMandatoryContainer = document.getElementById('non-mandatory-chips-container');
  if (nonMandatoryContainer) {
    nonMandatoryContainer.innerHTML = '';
  }

  // Step 4: Reset audio language dropdown input to empty (removes selected value display)
  const audioLangInput = document.querySelector('[data-dropdown="audioLanguage"] .dropdown-input');
  if (audioLangInput) {
    audioLangInput.value = '';
    audioLangInput.removeAttribute('data-value');

    // Also remove the 'selected' CSS class from all audio language items so
    // the dropdown list doesn't still show them as checked after clearing
    const audioItems = document.querySelectorAll('[data-dropdown="audioLanguage"] .dropdown-item.selected');
    audioItems.forEach(item => item.classList.remove('selected'));
  }

  // Step 5: Reset subtitle language dropdown input to empty
  const subtitleLangInput = document.querySelector('[data-dropdown="subtitleLanguage"] .dropdown-input');
  if (subtitleLangInput) {
    subtitleLangInput.value = '';
    subtitleLangInput.removeAttribute('data-value');

    // Remove selected state from all subtitle language items
    const subtitleItems = document.querySelectorAll('[data-dropdown="subtitleLanguage"] .dropdown-item.selected');
    subtitleItems.forEach(item => item.classList.remove('selected'));
  }

  console.log("🗑️ All language chips and dropdown selections cleared");
}

/**
 * Restore the saved default audio language after a tab/url change.
 * Subtitle language is intentionally left blank on every tab change.
 */
export async function restoreAudioLanguageDefault() {
  const saved = await loadDropdownDefaults();
  const id = saved?.ids?.[DROPDOWN_TYPES.AUDIO_LANGUAGE];
  const label = saved?.labels?.[DROPDOWN_TYPES.AUDIO_LANGUAGE];
  if (!id || !label) return; // no default saved — stay blank

  setDropdownSelection(DROPDOWN_TYPES.AUDIO_LANGUAGE, id, label);
  selectedValues[DROPDOWN_TYPES.AUDIO_LANGUAGE] = [id];

  // Mark the item as checked in the dropdown list
  const item = dropdownStates[DROPDOWN_TYPES.AUDIO_LANGUAGE]?.itemsContainer?.querySelector(`[data-value="${id}"]`);
  if (item) item.classList.add('selected');

  // Only render chips on sports platforms (multi-select).
  // On social/single-select platforms the value is already shown in the input field.
  if (isSportsPlatform(getCurrentPlatform())) {
    renderSelectedLanguageChips(DROPDOWN_TYPES.AUDIO_LANGUAGE);
  }
  console.log(`🔁 Audio language default restored: ${label}`);
}

/**
 * Initialize default values functionality  for dropdowns
 */
export async function initializeDefaultValues() {
  const markButton = document.getElementById("markDefaultBtn");
  const deleteButton = document.getElementById("deleteDefaultBtn");

  if (!markButton || !deleteButton) {
    console.warn("Default buttons not found");
    return;
  }

  // Load existing defaults
  await loadDefaults();

  async function saveDefaults() {
    const existingDefaults = await loadDropdownDefaults();
    let defaultData = {
      ids: {},
      labels: {}
    };

    if (existingDefaults) {
      defaultData.ids = { ...existingDefaults.ids };
      defaultData.labels = { ...existingDefaults.labels };
    }

    // Add current selections
    Object.entries(dropdownStates).forEach(([type, state]) => {
      // Skip subtitle language from defaults
      if (type === DROPDOWN_TYPES.SUBTITLE_LANGUAGE) return;
      if (type === DROPDOWN_TYPES.WEBSITE_LANGUAGE) return;

      // Special handling for Audio Language on Default Platform (Multiselect)
      // Save only the FIRST selected item as default
      if (type === DROPDOWN_TYPES.AUDIO_LANGUAGE && Array.isArray(selectedValues[type])) {
        if (selectedValues[type].length > 0) {
          const firstId = selectedValues[type][0];
          // Find the label for this ID
          const item = state.itemsContainer.querySelector(`[data-value="${firstId}"]`);
          const firstLabel = item ? item.textContent : firstId;

          defaultData.ids[type] = firstId;
          defaultData.labels[type] = firstLabel;
          console.log(`💾 Saving first audio language as default: ${firstLabel} (${firstId})`);
        }
        return;
      }

      if (state?.selectedId && state?.selectedLabel) {
        defaultData.ids[type] = state.selectedId;
        defaultData.labels[type] = state.selectedLabel;
      }
    });

    await saveDropdownDefaults(defaultData);
    displaySuccessMessage(SUCCESS_MESSAGES.DEFAULTS_SAVED, 2000);
    await updateDefaultButtonsVisibility();
  }

  async function loadDefaults() {
    const savedDefaults = await loadDropdownDefaults();
    if (!savedDefaults) {
      console.log("📂 No saved defaults found");
      return;
    }

    console.log("📂 Loading saved defaults:", savedDefaults);

    try {
      // Apply defaults to dropdowns
      Object.entries(savedDefaults.ids).forEach(([type, id]) => {
        const state = dropdownStates[type];
        const label = savedDefaults.labels[type];
        if (state && id && label) {
          setDropdownSelection(type, id, label);

          // Force Array for Audio Language
          if (type === DROPDOWN_TYPES.AUDIO_LANGUAGE) {
            selectedValues[type] = [id];
          } else {
            selectedValues[type] = id;
          }
        }
      });
      // Special handling for client selection - load assets if client is selected
      if (selectedValues.client) {

        // Check if client is Nagra and update DDL Index 1 requirement
        await updateDDLIndex1Requirement(selectedValues.client);
        await handleClientSelection(selectedValues.client, true);  // Fetch assets for the client

        // Fetch assets for the client if not already selected  
        if (!selectedValues.asset) {
          console.log("🔄 Client default selected, fetching assets...");
        }
      }

    } catch (error) {
      console.error("⚠️ Error loading defaults:", error);
      await chrome.storage.local.remove(["dropdownDefaults"]); // Clean up corrupted data
    }


    await updateDefaultButtonsVisibility();
  }

  async function deleteDefaults() {
    await deleteDropdownDefaults();
    displaySuccessMessage(SUCCESS_MESSAGES.DEFAULTS_DELETED, 2000);

    // Clear all dropdown selections
    Object.keys(selectedValues).forEach(type => {
      clearDropdownSelection(type);
    });

    // Reload dropdown data from cache
    const { dropdownData } = await chrome.storage.local.get(["dropdownData"]);
    if (dropdownData) {
      console.log("🔄 Reloading dropdown data after clearing defaults...");
      loadDropdownData(dropdownData);
    }

    await updateDefaultButtonsVisibility();
  }

  /**
   * Update default buttons visibility based on current state
   */
  async function updateDefaultButtonsVisibility() {
    const savedDefaults = await loadDropdownDefaults();
    const hasAnySelection = Object.values(selectedValues).some(value => value !== null);

    // Show mark button only if there are selections
    markButton.style.display = hasAnySelection ? "inline-block" : "none";

    // Show delete button only if defaults exist
    deleteButton.style.display = savedDefaults ? "inline-block" : "none";

    console.log(`📋 Buttons updated - Selections: ${hasAnySelection}, Defaults: ${!!savedDefaults}`);
  }

  // Event listeners
  markButton.addEventListener("click", async () => {
    const selectedCount = Object.values(selectedValues).filter(Boolean).length;
    console.log(`💾 Marking ${selectedCount} current selections as defaults...`);
    await saveDefaults();
  });

  deleteButton.addEventListener("click", async () => {
    console.log("🗑️ Deleting saved defaults...");
    await deleteDefaults();
  });


  // Make updateDefaultButtonsVisibility globally available for manual triggers
  window.updateDefaultButtons = updateDefaultButtonsVisibility;

  // Initial button visibility update
  await updateDefaultButtonsVisibility();
}

/**
 * Render selected language chips
 */
function renderSelectedLanguageChips(type) {
  const state = dropdownStates[type];
  if (!state) return;

  // Restore input visibility (if it was hidden by previous experiment)
  state.input.style.display = '';
  // Remove fake select box if exists
  const selectBox = state.inputGroup.querySelector('.select-box');
  if (selectBox) selectBox.remove();


  // Determine Target Container based on where the dropdown currently is
  const parentGridId = state.inputGroup.parentElement ? state.inputGroup.parentElement.id : '';
  let targetContainerId = 'mandatory-chips-container'; // Default

  if (parentGridId === 'non-mandatory-grid') {
    targetContainerId = 'non-mandatory-chips-container';
  }

  const container = document.getElementById(targetContainerId);
  if (!container) return;

  // We append to the shared container, so we need to clear ONLY clarity for this specific type
  // OR we can wrap chips for this type in a span
  // Easier approach: Just clear existing chips for this type from BOTH containers first

  // clear from mandatory
  document.querySelectorAll(`#mandatory-chips-container .chip-${type}`).forEach(el => el.remove());
  // clear from non-mandatory
  document.querySelectorAll(`#non-mandatory-chips-container .chip-${type}`).forEach(el => el.remove());

  selectedValues[type].forEach(id => {
    // Find label from dropdown items
    const item = state.itemsContainer.querySelector(`[data-value="${id}"]`);
    const label = item ? item.textContent : id;

    const chip = document.createElement('div');
    chip.className = `language-chip chip-${type}`; // Add type class for targeting
    chip.innerHTML = `
      ${label}
      <span class="chip-remove" data-id="${id}">&times;</span>
    `;

    chip.querySelector('.chip-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      removeLanguageSelection(type, id);
    });

    container.appendChild(chip);
  });
}

/**
 * Remove a language selection from chip
 */
function removeLanguageSelection(type, id) {
  const index = selectedValues[type].indexOf(id);
  if (index !== -1) {
    selectedValues[type].splice(index, 1);

    // Update Dropdown UI
    const state = dropdownStates[type];
    const item = state.itemsContainer.querySelector(`[data-value="${id}"]`);
    if (item) item.classList.remove('selected');

    // Update Input
    state.input.value = selectedValues[type].length > 0
      ? `${selectedValues[type].length} Selected`
      : '';
    state.input.setAttribute('data-value', JSON.stringify(selectedValues[type]));

    updateDropdownLabelState(type);
    renderSelectedLanguageChips(type);
  }
}

