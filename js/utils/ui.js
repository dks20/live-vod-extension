/**
 * UI Utilities - Display messages and manage button states
 * 
 * Provides functions for:
 * - Error and success message display
 * - Button state management (loading, disabled, etc.)
 * - UI feedback and user notifications
 */

/**
 * Show error message in error container
 * 
 * Displays error messages to user in a consistent UI container
 * Supports both single error messages and arrays of errors
 * 
 * @param {string} errorMessage - Single error message to display
 * @param {Array} errorMessages - Optional array of multiple error messages
 */
export function displayErrorMessage(errorMessage, errorMessages = null) {
  const errorDiv = document.getElementById('error-div');
  const errorContainer = document.getElementById('error-container');

  // Safety check - ensure UI elements exist
  if (!errorDiv || !errorContainer) {
    console.warn('Error container elements not found');
    return;
  }

  if (errorMessage) {
    console.log("errorMessages", errorMessages);
    if (errorMessages && Array.isArray(errorMessages) && errorMessages.length > 0) {
      // Display multiple errors with numbers
      errorDiv.innerHTML = errorMessages.map(msg => `•••> ${msg}`).join('<br>');
    } else {
      // Display single error message
      errorDiv.textContent = errorMessage;
    }
    
    // Make error container visible
    errorContainer.style.display = 'block';
  } else {
    // Clear error message and hide container
    errorDiv.textContent = '';
    errorContainer.style.display = 'none';
  }
}

/**
 * Show success message with auto-hide
 */
export function displaySuccessMessage(message, autoHideTime = 2000) {
  const loadingContainer = document.getElementById("loading-container");
  const loadingDiv = document.getElementById("loading-div");

  if (!loadingContainer || !loadingDiv) {
    console.warn('Loading container elements not found');
    return;
  }

  loadingDiv.textContent = message;
  loadingContainer.classList.add("alert-primary");
  loadingContainer.style.display = "block";

  // Auto-hide after specified time
  if (autoHideTime > 0) {
    setTimeout(() => {
      loadingContainer.style.animation = "fadeOut 0.3s ease-out forwards";
      setTimeout(() => {
        loadingContainer.style.display = "none";
        loadingContainer.style.animation = "slideDown 0.3s ease-out";
      }, 300);
    }, autoHideTime);
  }
}

/**
 * Show error message in loading container with auto-hide
 */
export function displayLoadingErrorMessage(message, autoHideTime = 3000) {
  const loadingContainer = document.getElementById("loading-container");
  const loadingDiv = document.getElementById("loading-div");

  if (!loadingContainer || !loadingDiv) {
    console.warn('Loading container elements not found');
    return;
  }

  loadingDiv.textContent = message;
  loadingContainer.classList.add("alert-danger");
  loadingContainer.style.display = "block";

  // Auto-hide after specified time
  setTimeout(() => {
    loadingContainer.style.animation = "fadeOut 0.3s ease-out forwards";
    setTimeout(() => {
      loadingContainer.style.display = "none";
      loadingContainer.style.animation = "slideDown 0.3s ease-out";
    }, 300);
  }, autoHideTime);
}

/**
 * Manage button states (loading, error, success)
 */
export function setButtonState(button, { text, color, loading = false, shake = false, resetAfter = 0 }) {
  if (!button) {
    console.warn('Button element not provided');
    return;
  }

  // Store original text if not already stored
  const originalText = button.dataset.originalText || button.textContent;
  if (!button.dataset.originalText) {
    button.dataset.originalText = originalText;
  }

  // Apply button state
  button.disabled = loading;
  button.style.backgroundColor = color;
  button.textContent = loading ? `${text} ⏳` : text;

  // Handle shake animation
  if (shake) {
    button.classList.add("shake");
  } else {
    button.classList.remove("shake");
  }

  // Auto-reset after specified time
  if (resetAfter > 0) {
    setTimeout(() => {
      button.style.backgroundColor = "#13356e"; // Default button color
      button.textContent = originalText;
      button.disabled = false;
      button.classList.remove("shake");
    }, resetAfter);
  }
}

/**
 * Hide error container
 */
export function hideErrorContainer() {
  const errorContainer = document.getElementById('error-container');
  if (errorContainer) {
    errorContainer.style.display = 'none';
  }
}

/**
 * Show loading message
 */
export function showLoadingMessage(message) {
  const loadingContainer = document.getElementById("loading-container");
  const loadingDiv = document.getElementById("loading-div");

  if (!loadingContainer || !loadingDiv) {
    console.warn('Loading container elements not found');
    return;
  }

  loadingDiv.textContent = message;
  loadingContainer.style.display = "block";
}

/**
 * Hide loading message
 */
export function hideLoadingMessage() {
  const loadingContainer = document.getElementById("loading-container");
  if (loadingContainer) {
    loadingContainer.style.display = "none";
  }
}

// ✅ Clean URL helper — only removes query part if present
export function cleanUrl(url) {
          if (!url || typeof url !== "string") return null;
          const qIndex = url.indexOf("?");
          return qIndex !== -1 ? url.slice(0, qIndex).trim() : url.trim();
        };