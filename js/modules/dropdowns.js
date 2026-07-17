/**
* Dropdown System Module - Simplified
* 
* Handles all dropdown functionality including:
* - Loading data from API
* - Managing user selections
* - Saving/loading defaults
* - Client-specific validation (Nagra clients)
*/

import { DROPDOWN_TYPES, CSS_CLASSES, SUCCESS_MESSAGES } from '../config.js';
import { isSportsPlatform } from '../platforms.js';
import { getCurrentPlatform } from '../state.js';
import { displaySuccessMessage, displayLoadingErrorMessage, hideLoadingMessage } from '../utils/ui.js';
import { saveDropdownDefaults, loadDropdownDefaults, deleteDropdownDefaults, checkIsNagraClient, deleteKeywordDefault } from '../utils/storage.js';
import { fetchAssets } from '../../api.js';

// Store dropdown container states (open/closed, selected values)
const dropdownStates = {};

// Store selected IDs for each dropdown type
// Used to track what user has selected and for saving defaults
const selectedValues = {
  client: null,
  asset: null,
  tvChannel: null,
  searchEngine: null,
  country: null,         // Reporting country (Social / Sports)
  sellerCountry: null,   // Seller's country (Marketplace only)
  audioLanguage: [],     // Always Array (multi-select)
  infringement: null,
  clientShare: null,
  qualityOfPrint: null,
  subtitleLanguage: [], // Always Array (multi-select)
};

/**
 * Load dropdown data into all dropdowns 
 * Called when API data is received to populate all dropdown options
 */
export function loadDropdownData(data) {
  populateDropdown(DROPDOWN_TYPES.CLIENT, data.clients || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.SEARCH_ENGINE, data.searchengines || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.TV_CHANNELS, data.channels || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.COUNTRY, data.countries || [], 'id', 'name');
  // Seller Country reuses the same countries list but is a separate dropdown for Marketplace
  populateDropdown(DROPDOWN_TYPES.SELLER_COUNTRY, data.countries || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.INFRINGEMENT, data.infringementtypes || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.AUDIO_LANGUAGE, data.languages || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.WEBSITE_LANGUAGE, data.languages || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.PRINT_QUALITY, data.qualityofprints || [], 'id', 'name');
  populateDropdown(DROPDOWN_TYPES.SUBTITLE_LANGUAGE, data.languages || [], 'id', 'name');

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
  // Find all dropdown containers and initialize each one.
  document.querySelectorAll(".dropdown-container").forEach(container => {
    const type = container.dataset.dropdown; // Read type from HTML data attribute
    initializeDropdownContainer(container, type);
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

  // Store dropdown state per type: DOM refs + open/closed + selected items.
  dropdownStates[type] = {
    container, input, content, searchBox, itemsContainer, caret, inputGroup, clearBtn,
    selectedId: null, selectedLabel: null, isOpen: false, items: []
  };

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

// Returns true for dropdowns that allow multiple simultaneous selections:
// subtitle language (always multi-select), audio language (multi-select on Sports only).
function isMultiSelectDropdown(type) {
  return type === DROPDOWN_TYPES.SUBTITLE_LANGUAGE ||
    (type === DROPDOWN_TYPES.AUDIO_LANGUAGE && isSportsPlatform(getCurrentPlatform()));
}

// Toggle a multi-select language item on/off without closing the dropdown.
// Capped at 4 for audio language, 5 for subtitle language.
function handleMultiSelectLanguage(type, id, label) {
  const state = dropdownStates[type];
  if (!state) return;

  const maxSelection = type === DROPDOWN_TYPES.AUDIO_LANGUAGE ? 4 : 5;
  const index = selectedValues[type].indexOf(id);

  if (index === -1) {
    // Add — enforce the selection cap.
    if (selectedValues[type].length >= maxSelection) return;
    selectedValues[type].push(id);
  } else {
    selectedValues[type].splice(index, 1);
  }

  // Toggle the selected class on the matching item in the dropdown list.
  const item = state.itemsContainer.querySelector(`[data-value="${id}"]`);
  if (item) item.classList.toggle('selected');

  // Show "N Selected" in the input field, or empty if all unselected.
  state.input.value = selectedValues[type].length > 0 ? `${selectedValues[type].length} Selected` : '';
  state.input.setAttribute('data-value', JSON.stringify(selectedValues[type]));

  renderSelectedLanguageChips(type);
  updateDropdownLabelState(type);
}

// Handle a user click on a dropdown item. Delegates multi-select dropdowns to
// handleMultiSelectLanguage, everything else is single-select.
async function selectDropdownItem(type, id, label) {
  const state = dropdownStates[type];
  if (!state) return;

  // Multi-select path: toggle the item, render chips, leave the dropdown open.
  if (isMultiSelectDropdown(type)) {
    handleMultiSelectLanguage(type, id, label);
    return;
  }

  // Single-select path.
  state.selectedId = id;
  state.selectedLabel = label;
  state.input.value = label;
  state.input.setAttribute('data-value', id);

  // Clear the search field for next time and un-hide any filtered items.
  state.searchBox.value = '';
  showAllDropdownItems(type);

  hideDropdownMenu(type);
  updateDropdownLabelState(type);

  // Audio language is always stored as an array internally so the data shape
  // stays consistent across single-select (Social) and multi-select (Sports).
  if (type === DROPDOWN_TYPES.AUDIO_LANGUAGE) {
    selectedValues[type] = [id];
    // On non-Sports platforms audio language is single-select — wipe any stale
    // chips left over from a previous Sports session.
    if (!isSportsPlatform(getCurrentPlatform())) {
      document.querySelectorAll(
        `#mandatory-chips-container .chip-${type}, #non-mandatory-chips-container .chip-${type}`
      ).forEach(el => el.remove());
    }
  } else {
    selectedValues[type] = id;
  }

  // Client change has side effects: DDL Index 1 requirement + asset fetch.
  if (type === DROPDOWN_TYPES.CLIENT) {
    updateDDLIndex1Requirement(id);
    handleClientSelection(id, false);
  }

  // Refresh the Mark/Delete Default button visibility since selections changed.
  updateDefaultButtonsVisibility();
}

// Add to dropdowns.js - Update UI when client changes
async function updateDDLIndex1Requirement(clientId) {
  const ddlInput1 = document.getElementById('ddlInput1');
  const ddlLabel = document.querySelector('label[for="ddlInput1"]');

  if (!ddlInput1 || !ddlLabel) return;

  const isNagra = await checkIsNagraClient(clientId);

  if (isNagra) {
    ddlInput1.required = true;
    ddlLabel.innerHTML = 'DDL Index 1 <span style="color: red;">*</span>';
    console.log('DDL Index 1 is mandatory (Nagra client)');
  } else {
    ddlInput1.required = false;
    ddlInput1.style.borderColor = '';
    ddlLabel.innerHTML = 'DDL Index 1';
    console.log('DDL Index 1 is optional (non-Nagra client)');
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
 * Clear dropdown selection and reset to empty state
 */
export function clearDropdownSelection(type) {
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

    // Always call renderSelectedLanguageChips when clearing audioLanguage.
    // Since selectedValues[type] is [] at this point, it will only remove old chips
    // from the DOM without adding new ones — works correctly on both Sports and Social.
    if (type === DROPDOWN_TYPES.SUBTITLE_LANGUAGE || type === DROPDOWN_TYPES.AUDIO_LANGUAGE) {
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
// Helper: set the asset search box's placeholder text and cursor style.
// Used by handleClientSelection to update the search box at each phase of the
// asset fetch (loading, success, empty, failure).
function setAssetSearchBoxState(placeholder, cursor) {
  const assetState = dropdownStates[DROPDOWN_TYPES.ASSET];
  if (assetState?.searchBox) {
    assetState.searchBox.placeholder = placeholder;
    assetState.searchBox.style.cursor = cursor;
  }
}

// Fetch and populate the asset dropdown when the user changes the client.
// Updates the asset search box state at each phase so the user knows what's
// happening (loading / empty / failed). If isSelected is true, the asset
// selection is preserved (used when restoring from saved defaults).
async function handleClientSelection(clientId, isSelected = false) {
  // Reset search box before fetch.
  setAssetSearchBoxState('Search assets...', 'text');

  // Clear the existing asset selection only when the user changed client.
  if (!isSelected) {
    selectedValues.asset = null;
    clearDropdownSelection(DROPDOWN_TYPES.ASSET);
  }

  try {
    displaySuccessMessage('Connecting to mediascan to fetch assets...', 0);
    setAssetSearchBoxState('Loading assets...', 'not-allowed');

    const result = await fetchAssets(clientId);

    if (result.success && result.data) {
      hideLoadingMessage();
      if (result.data.length > 0) {
        populateDropdown(DROPDOWN_TYPES.ASSET, result.data, 'id', 'name');
        console.log(`Found ${result.data.length} assets for client ${clientId}`);
        // Assets loaded — re-enable the search box.
        setAssetSearchBoxState('Search assets...', 'text');
      } else {
        // No assets returned — keep the cursor blocked so the user can't search
        // an empty list.
        setAssetSearchBoxState('No assets found', 'not-allowed');
      }
    } else {
      // API-level failure (e.g. backend returned an error status).
      setAssetSearchBoxState('Not able to fetch assets', 'not-allowed');
      displayLoadingErrorMessage('Failed to fetch assets, check mediascan', 3000);
      console.error('Failed to fetch assets:', result.error);
    }
  } catch (error) {
    console.error('Failed to fetch assets:', error);
  }
}

/**
 * Get selected value for dropdown
 */
export function getSelectedValue(type) {
  return selectedValues[type] || null;
}

/**
 * Restore the saved audio language default after a scan clears the form.
 * Always restores exactly 1 language (the saved default) regardless of platform.
 * On Sports: renders as a chip. On Social/Marketplace: shows in the input field.
 */
export async function restoreAudioLanguageDefault() {
  const saved = await loadDropdownDefaults();
  const id = saved?.ids?.[DROPDOWN_TYPES.AUDIO_LANGUAGE];
  const label = saved?.labels?.[DROPDOWN_TYPES.AUDIO_LANGUAGE];

  if (!id || !label) return; // no default saved — leave blank

  // Set the dropdown input and internal state
  setDropdownSelection(DROPDOWN_TYPES.AUDIO_LANGUAGE, id, label);
  selectedValues[DROPDOWN_TYPES.AUDIO_LANGUAGE] = [id];

  // Mark the item as checked in the dropdown list
  const item = dropdownStates[DROPDOWN_TYPES.AUDIO_LANGUAGE]
    ?.itemsContainer?.querySelector(`[data-value="${id}"]`);
  if (item) item.classList.add('selected');

  // On Sports: render as a chip (multi-select mode). On Social: the input field is enough.
  if (isSportsPlatform(getCurrentPlatform())) {
    renderSelectedLanguageChips(DROPDOWN_TYPES.AUDIO_LANGUAGE);
  }

  console.log('Audio language default restored:', label);
}


/**
 * Initialize default values functionality  for dropdowns
 */
// Save the user's current dropdown selections as defaults in chrome.storage.local.
// Subtitle and Website language are excluded. For audio language (multi-select on
// Sports), only the first selected item is saved as the default.
async function saveDefaults() {
  const existingDefaults = await loadDropdownDefaults();
  const defaultData = {
    ids: { ...(existingDefaults?.ids || {}) },
    labels: { ...(existingDefaults?.labels || {}) }
  };

  Object.entries(dropdownStates).forEach(([type, state]) => {
    if (type === DROPDOWN_TYPES.SUBTITLE_LANGUAGE) return;
    if (type === DROPDOWN_TYPES.WEBSITE_LANGUAGE) return;

    // For audio language, save only the first selected item as the default.
    if (type === DROPDOWN_TYPES.AUDIO_LANGUAGE && Array.isArray(selectedValues[type])) {
      if (selectedValues[type].length > 0) {
        const firstId = selectedValues[type][0];
        const item = state.itemsContainer.querySelector(`[data-value="${firstId}"]`);
        const firstLabel = item ? item.textContent : firstId;
        defaultData.ids[type] = firstId;
        defaultData.labels[type] = firstLabel;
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

// Load saved defaults from chrome.storage.local and apply them to the dropdowns.
// Also handles the side effects of selecting a client default: fetch its assets
// and update the DDL Index 1 requirement label.
async function loadDefaults() {
  const savedDefaults = await loadDropdownDefaults();
  if (!savedDefaults) return;

  try {
    Object.entries(savedDefaults.ids).forEach(([type, id]) => {
      const state = dropdownStates[type];
      const label = savedDefaults.labels[type];
      if (state && id && label) {
        setDropdownSelection(type, id, label);
        // Audio language is always stored as an array internally.
        selectedValues[type] = type === DROPDOWN_TYPES.AUDIO_LANGUAGE ? [id] : id;
      }
    });

    // If a client default was loaded, fetch its assets and update DDL Index 1.
    if (selectedValues.client) {
      await updateDDLIndex1Requirement(selectedValues.client);
      await handleClientSelection(selectedValues.client, true);
    }
  } catch (error) {
    console.error('Error loading defaults:', error);
    await chrome.storage.local.remove(['dropdownDefaults']); // wipe corrupted data
  }

  await updateDefaultButtonsVisibility();
}

// Delete saved defaults from storage, clear all dropdown selections in the UI,
// and reload the dropdown data from the cached API response.
async function deleteDefaults() {
  await deleteDropdownDefaults();
  displaySuccessMessage(SUCCESS_MESSAGES.DEFAULTS_DELETED, 2000);

  Object.keys(selectedValues).forEach(type => clearDropdownSelection(type));

  const { dropdownData } = await chrome.storage.local.get(['dropdownData']);
  if (dropdownData) loadDropdownData(dropdownData);

  await updateDefaultButtonsVisibility();
}

// Show/hide the "Mark Default" and "Delete Default" buttons based on whether
// the user has any current selection and whether any saved defaults exist.
async function updateDefaultButtonsVisibility() {
  const markButton = document.getElementById('markDefaultBtn');
  const deleteButton = document.getElementById('deleteDefaultBtn');
  if (!markButton || !deleteButton) return;

  const savedDefaults = await loadDropdownDefaults();
  const hasAnySelection = Object.values(selectedValues).some(v => v !== null && !(Array.isArray(v) && v.length === 0));

  markButton.style.display = hasAnySelection ? 'inline-block' : 'none';
  deleteButton.style.display = savedDefaults ? 'inline-block' : 'none';
}

// Wire up the "Mark Default" and "Delete Default" buttons. Called once during
// popup initialization. The handler functions themselves live at module scope
// above so any other code in the module can call them directly.
export async function initializeDefaultValues() {
  const markButton = document.getElementById('markDefaultBtn');
  const deleteButton = document.getElementById('deleteDefaultBtn');
  if (!markButton || !deleteButton) {
    console.warn('Default buttons not found');
    return;
  }

  await loadDefaults();

  markButton.addEventListener('click', () => saveDefaults());
  deleteButton.addEventListener('click', () => deleteDefaults());

  await updateDefaultButtonsVisibility();
}

/**
 * Render selected language chips
 */
function renderSelectedLanguageChips(type) {
  const state = dropdownStates[type];
  if (!state) return;

  state.input.style.display = '';

  // Pick the chip container based on which grid the dropdown currently lives in.
  const parentGridId = state.inputGroup.parentElement ? state.inputGroup.parentElement.id : '';
  const targetContainerId = parentGridId === 'non-mandatory-grid'
    ? 'non-mandatory-chips-container'
    : 'mandatory-chips-container';
  const container = document.getElementById(targetContainerId);
  if (!container) return;

  // Clear existing chips for this type from both containers before re-rendering
  // (chips could be in either container depending on the dropdown's current grid).
  document.querySelectorAll(`#mandatory-chips-container .chip-${type}`).forEach(el => el.remove());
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

/**
 * Auto-select any dropdown by fuzzy-matching a scraped text value.
 * Tries exact match first, then starts-with / contains.
 * @param {string} type - The dropdown type key (e.g. DROPDOWN_TYPES.SELLER_COUNTRY)
 * @param {string} scrapedName - The raw text to match against dropdown options
 */
export async function autoSelectDropdownByName(type, scrapedName) {
  if (!scrapedName) return false;

  const state = dropdownStates[type];
  if (!state || !state.items?.length) {
    console.warn(`[Auto-Select] Dropdown "${type}" not ready or empty`);
    return false;
  }

  const search = scrapedName.trim().toLowerCase();

  // 1. Exact match, 2. starts-with, 3. contains
  const match =
    state.items.find(i => i.name.toLowerCase() === search) ||
    state.items.find(i => i.name.toLowerCase().startsWith(search)) ||
    state.items.find(i => search.startsWith(i.name.toLowerCase()));

  if (match) {
    console.log(`[Auto-Select] ${type}: matched "${match.name}" (ID: ${match.id})`);
    await selectDropdownItem(type, match.id, match.name);
    return true;
  }

  console.warn(`[Auto-Select] ${type}: no match for "${scrapedName}"`);
  return false;
}


