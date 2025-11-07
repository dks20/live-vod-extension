// Simple per-site UI configuration and helpers

export const SITE_CONFIGS = [
  {
    id: 'youtube',
    match: /(^|\.)youtube\.com/i,
    label: 'YouTube',
    ui: {
      showPart1: false, // Hide infringing/source/m3u8 + Get URLs
      showGetUrlsBtn: false,
    }
  },
  {
    id: 'facebook',
    match: /(^|\.)facebook\.com/i,
    label: 'Facebook',
    ui: {
      showPart1: false,
      showGetUrlsBtn: false,
    }
  },
  {
    id: 'default',
    match: /.*/,
    label: 'Website',
    ui: {
      showPart1: true,
      showGetUrlsBtn: true,
    }
  }
];

export function detectSiteConfig(url) {
  if (!url || typeof url !== 'string') return SITE_CONFIGS[SITE_CONFIGS.length - 1];
  return SITE_CONFIGS.find(cfg => cfg.match.test(url)) || SITE_CONFIGS[SITE_CONFIGS.length - 1];
}

export function applySiteUI(config) {
  try {
    const part1 = document.getElementById('part1');
    const getUrlsBtn = document.getElementById('getUrlsBtn');
    const searchEngineInput = document.querySelector('.input-group input.input[readonly][data-selected-id]');

    if (part1) part1.style.display = config.ui.showPart1 ? 'block' : 'none';
    if (getUrlsBtn) getUrlsBtn.style.display = config.ui.showGetUrlsBtn ? 'inline-block' : 'none';

    // Update the fixed Search Engine display value to site label
    if (searchEngineInput) {
      searchEngineInput.value = config.label || 'Website';
    }
  } catch (_) {
    // no-op: UI best-effort
  }
}


