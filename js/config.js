/**
 * Configuration - Essential constants and settings
 * 
 * Contains only the configurations actually used in the codebase
 */

// Required form fields for validation
export const REQUIRED_FORM_FIELDS_FOR_SPORTS = [
  'userId', 'clientId', 'assetId', 'tvChannelId', 'countryId',
  'searchEngineId', 'audioLanguageId', 'infringementId', 'clientShare',
  'infringingUrl', 'sourceUrl', 'keyword'
];
export const REQUIRED_FORM_FIELDS_FOR_SOCIALMEDIA = [
  'userId', 'clientId', 'assetId', 'countryId',
  'audioLanguageId', 'infringementId', 'clientShare',
  'keyword'
];

// Invalid source URL values that should trigger validation errors
export const INVALID_SOURCE_URL_VALUES = [
  "No iframe URLs found",
  "Loading..."
];

// Dropdown types used throughout the application
export const DROPDOWN_TYPES = {
  CLIENT: 'client',           // Client selection dropdown
  ASSET: 'asset',             // Asset selection dropdown
  TV_CHANNELS: 'tvChannels', // TV channels dropdown
  SEARCH_ENGINE: 'searchEngine',
  COUNTRY: 'country',         // Country selection dropdown
  AUDIO_LANGUAGE: 'audioLanguage',       // Language selection dropdown
  WEBSITE_LANGUAGE: 'websiteLanguage',
  INFRINGEMENT: 'infringement', // Infringement type dropdown
  CLIENT_SHARE: 'clientShare', // Client share (Yes/No) dropdown
  PRINT_QUALITY: 'qualityOfPrint',
  SUBTITLE_LANGUAGE: 'subtitleLanguage'
};

// // DOM element IDs used in dropdown functionality
// export const ELEMENT_IDS = {
//   MARK_DEFAULT_BTN: 'markDefaultBtn',   // Mark default button
//   DELETE_DEFAULT_BTN: 'deleteDefaultBtn' // Delete default button
// };

// CSS class names used for dropdown styling and state management
export const CSS_CLASSES = {
  DROPDOWN_ITEM: 'dropdown-item',  // Individual dropdown option
  LABEL_UP: 'label-up',            // Label in "up" position
  SHOW: 'show',                    // Show dropdown content
  UP: 'up',                        // Dropdown caret up position
  HAS_VALUE: 'has-value',          // Input has a value
  EMPTY: 'empty'                   // Input is empty
};

// Success messages for dropdown operations
export const SUCCESS_MESSAGES = {
  DEFAULTS_SAVED: 'Defaults saved successfully!',   // When defaults are saved
  DEFAULTS_DELETED: 'Defaults deleted successfully!' // When defaults are deleted
};